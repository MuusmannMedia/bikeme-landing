BEGIN;

-- Stop atomically if a previously installed read gate or cleanup hook differs
-- from the checked migration lineage. Do not overwrite locally changed contracts.
DO $preflight$
DECLARE
  expected record;
  installed_digest text;
BEGIN
  FOR expected IN
    SELECT * FROM (VALUES
      ('public.club_gallery_page(uuid,timestamptz,uuid)', 'ac5b49c765cc6e126735bb8c71e93a0f'),
      ('public.club_gallery_image(uuid,uuid,boolean)', '38c66b421c9e6ecaa85c7fc2f16baabe'),
      ('public.club_gallery_report(uuid,uuid,text,text,text)', '49b43cfc5659b747551907cfdb5bf79f'),
      ('club_private.gallery_discussion_actor(uuid,uuid,boolean)', '4dc61874960ab50f98dc84155d0c6d15'),
      ('public.club_gallery_report_comment(uuid,uuid,uuid,text,text,text)', 'b244c349c54d8ca6ea140952406ce19d'),
      ('public.club_post_image_read(uuid,uuid,uuid,boolean)', 'a8134a37ab9a33855698e7573c57fd59'),
      ('public.club_post_image_index(uuid,uuid[])', '30c33654b7eba80b3af3471c191674c3'),
      ('public.club_post_attachments(uuid,uuid)', '25bd2981352b914890aa1e7e1fdd343c'),
      ('public.club_post_attachment_image(uuid,uuid,uuid,boolean)', '6287f3a04afc1be4ef1746537fda1904'),
      ('club_private.delete_post_image()', '47f42bb469d2c330c14da853ad6a6304')
    ) AS digests(signature, body_md5)
  LOOP
    SELECT md5(p.prosrc) INTO installed_digest
    FROM pg_proc p WHERE p.oid = to_regprocedure(expected.signature);
    IF installed_digest IS DISTINCT FROM expected.body_md5 THEN
      RAISE EXCEPTION 'PHOTO_REVIEW_BASELINE_CHANGED: %', expected.signature;
    END IF;
  END LOOP;
END;
$preflight$;

-- Existing media was already published. New uploads enter the private queue,
-- including uploads from older app versions and calls to the legacy image API.
ALTER TABLE club_private.gallery_photos
  ADD COLUMN review_status text NOT NULL DEFAULT 'approved'
    CHECK (review_status IN ('pending', 'approved', 'rejected')),
  ADD COLUMN reviewed_at timestamptz,
  ADD COLUMN reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE club_private.gallery_photos ALTER COLUMN review_status SET DEFAULT 'pending';

ALTER TABLE club_private.post_attachments
  ADD COLUMN review_status text NOT NULL DEFAULT 'approved'
    CHECK (review_status IN ('pending', 'approved', 'rejected')),
  ADD COLUMN reviewed_at timestamptz,
  ADD COLUMN reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE club_private.post_attachments ALTER COLUMN review_status SET DEFAULT 'pending';

ALTER TABLE club_private.post_images
  ADD COLUMN review_created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN review_status text NOT NULL DEFAULT 'approved'
    CHECK (review_status IN ('pending', 'approved', 'rejected')),
  ADD COLUMN reviewed_at timestamptz,
  ADD COLUMN reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE club_private.post_images
  ALTER COLUMN review_created_at SET DEFAULT clock_timestamp(),
  ALTER COLUMN review_status SET DEFAULT 'pending';

ALTER TABLE club_private.post_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE club_private.post_images ENABLE ROW LEVEL SECURITY;

CREATE INDEX gallery_photo_review_page
  ON club_private.gallery_photos(club_id, created_at DESC, id DESC)
  WHERE review_status <> 'approved';
CREATE INDEX post_attachment_review_page
  ON club_private.post_attachments(post_id, created_at DESC, id DESC)
  WHERE review_status <> 'approved';

CREATE FUNCTION club_private.reset_post_image_review() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  new.review_created_at := clock_timestamp();
  new.review_status := 'pending';
  new.reviewed_at := NULL;
  new.reviewed_by := NULL;
  RETURN new;
END;
$$;

-- The legacy single-image upload uses an upsert. A replacement must never
-- inherit approval, including a newer crop of the same original.
CREATE TRIGGER reset_post_image_review
  BEFORE UPDATE OF revision, source_jpeg, cropped_jpeg, frame ON club_private.post_images
  FOR EACH ROW WHEN (
    old.revision IS DISTINCT FROM new.revision
    OR old.source_jpeg IS DISTINCT FROM new.source_jpeg
    OR old.cropped_jpeg IS DISTINCT FROM new.cropped_jpeg
    OR old.frame IS DISTINCT FROM new.frame
  ) EXECUTE FUNCTION club_private.reset_post_image_review();

-- Account deletion can leave an anonymized text placeholder for replies.
-- The attachments on such a post must be erased just like a deleted post.
CREATE TRIGGER erase_anonymized_post_media
  AFTER UPDATE OF author_id ON public.club_posts
  FOR EACH ROW WHEN (
    old.author_id IS NOT NULL AND new.author_id IS NULL
    AND new.deleted_at IS NOT DISTINCT FROM old.deleted_at
  ) EXECUTE FUNCTION club_private.delete_post_image();
CREATE OR REPLACE FUNCTION public.club_gallery_page(p_club uuid, p_before_time timestamptz DEFAULT NULL, p_before_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE actor uuid := club_private.content_member(p_club);
BEGIN
  IF num_nonnulls(p_before_time,p_before_id) NOT IN (0,2) THEN RAISE EXCEPTION 'GALLERY_INPUT' USING ERRCODE='22023'; END IF;
  RETURN (
    SELECT jsonb_build_object('role',club_private.role_for(p_club,actor),'items',coalesce(jsonb_agg(jsonb_build_object('id',p.id,'createdAt',p.created_at,'caption',p.caption,
      'uploader',profile.display_name,'own',p.author_id=actor,'width',p.width,'height',p.height)
      ORDER BY p.created_at DESC,p.id DESC),'[]'::jsonb))
    FROM (SELECT id,created_at,caption,author_id,width,height FROM club_private.gallery_photos
      WHERE club_id=p_club AND review_status='approved' AND club_private.block_visible(author_id)
        AND (p_before_id IS NULL OR (created_at,id)<(p_before_time,p_before_id))
      ORDER BY created_at DESC,id DESC LIMIT 25) p
    LEFT JOIN public.profiles profile ON profile.id=p.author_id
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.club_gallery_image(p_club uuid, p_photo uuid, p_thumbnail boolean)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE actor uuid := club_private.content_member(p_club); encoded text;
BEGIN
  SELECT replace(encode(CASE WHEN p_thumbnail THEN p.thumbnail ELSE i.image END,'base64'), E'\n','') INTO encoded
  FROM club_private.gallery_photos p JOIN club_private.gallery_images i ON i.id=p.id
  WHERE p.club_id=p_club AND p.id=p_photo AND p.review_status='approved' AND club_private.block_visible(p.author_id);
  IF NOT FOUND THEN RAISE EXCEPTION 'GALLERY_UNAVAILABLE' USING ERRCODE='P0002'; END IF;
  RETURN encoded;
END;
$$;

CREATE OR REPLACE FUNCTION public.club_gallery_report(p_club uuid, p_photo uuid, p_destination text, p_reason text, p_detail text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE actor uuid := club_private.content_member(p_club,true); photo club_private.gallery_photos; report uuid;
BEGIN
  IF p_destination IS NULL OR p_destination NOT IN ('club','bikeMe') OR p_reason IS NULL
    OR p_reason NOT IN ('spam','harassment','unsafe','other') OR char_length(coalesce(p_detail,''))>500 THEN
    RAISE EXCEPTION 'GALLERY_INPUT' USING ERRCODE='22023';
  END IF;
  IF p_destination='club' THEN
    IF EXISTS(SELECT 1 FROM club_private.content_reports WHERE club_id=p_club AND target_kind='photo' AND target_id=p_photo AND reporter_id=actor) THEN RETURN; END IF;
  ELSE
    IF EXISTS(SELECT 1 FROM club_private.bike_me_reports WHERE club_id=p_club AND target_kind='photo' AND target_id=p_photo AND reporter_id=actor) THEN RETURN; END IF;
  END IF;
  SELECT * INTO photo FROM club_private.gallery_photos WHERE club_id=p_club AND id=p_photo AND review_status='approved';
  IF NOT FOUND THEN RAISE EXCEPTION 'GALLERY_UNAVAILABLE' USING ERRCODE='P0002'; END IF;
  IF photo.author_id=actor THEN RAISE EXCEPTION 'GALLERY_ACCESS' USING ERRCODE='42501'; END IF;
  PERFORM club_private.require_visible_target(actor,photo.author_id,'GALLERY_UNAVAILABLE','P0002');
  IF p_destination='club' THEN
    INSERT INTO club_private.content_reports(club_id,reporter_id,target_kind,target_id,reason,detail,snapshot)
    VALUES(p_club,actor,'photo',p_photo,p_reason,btrim(coalesce(p_detail,'')),
      jsonb_build_object('kind','photo','id',p_photo,'club_id',p_club,'author_id',photo.author_id,
      'body',photo.caption,'created_at',photo.created_at,'version',1,
      'display_name',(SELECT display_name FROM public.profiles WHERE id=photo.author_id)))
    RETURNING id INTO report;
    INSERT INTO club_private.gallery_club_evidence VALUES(report,p_photo);
  ELSE
    INSERT INTO club_private.bike_me_reports(club_id,target_kind,target_id,author_id,reporter_id,body,reason,detail)
    VALUES(p_club,'photo',p_photo,photo.author_id,actor,photo.caption,p_reason,btrim(coalesce(p_detail,'')))
    RETURNING id INTO report;
    INSERT INTO club_private.gallery_support_evidence VALUES(report,p_photo);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION club_private.gallery_discussion_actor(p_club uuid, p_photo uuid, p_write boolean DEFAULT false)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE actor uuid; uploader uuid;
BEGIN
  IF p_write THEN
    PERFORM club_private.require_account_not_deleting(club_private.require_user());
  END IF;
  actor := club_private.content_member(p_club,p_write);
  SELECT author_id INTO uploader FROM club_private.gallery_photos WHERE club_id=p_club AND id=p_photo AND review_status='approved';
  IF NOT FOUND OR NOT club_private.block_visible(uploader) THEN
    RAISE EXCEPTION 'GALLERY_UNAVAILABLE' USING ERRCODE='P0002';
  END IF;
  IF p_write THEN PERFORM club_private.require_visible_target(actor,uploader,'GALLERY_UNAVAILABLE','P0002'); END IF;
  RETURN actor;
END;
$$;

CREATE OR REPLACE FUNCTION public.club_gallery_report_comment(
  p_club uuid,p_photo uuid,p_comment uuid,p_destination text,p_reason text,p_detail text
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  actor uuid := club_private.content_member(p_club,true);
  comment club_private.gallery_comments;
  uploader uuid;
  report uuid;
BEGIN
  IF p_photo IS NULL OR p_comment IS NULL OR p_destination IS NULL OR p_destination NOT IN ('club','bikeMe')
    OR p_reason IS NULL OR p_reason NOT IN ('spam','harassment','unsafe','other') OR char_length(coalesce(p_detail,''))>500 THEN
    RAISE EXCEPTION 'GALLERY_INPUT' USING ERRCODE='22023';
  END IF;

  -- An accepted submission can be retried after removal. It cannot create
  -- another case, and a former member still fails the membership check.
  IF p_destination='club' THEN
    IF EXISTS(SELECT 1 FROM club_private.content_reports
      WHERE club_id=p_club AND target_kind='photo_comment' AND target_id=p_comment AND reporter_id=actor) THEN RETURN; END IF;
  ELSE
    IF EXISTS(SELECT 1 FROM club_private.bike_me_reports
      WHERE club_id=p_club AND target_kind='photo_comment' AND target_id=p_comment AND reporter_id=actor) THEN RETURN; END IF;
  END IF;

  SELECT author_id INTO uploader FROM club_private.gallery_photos WHERE club_id=p_club AND id=p_photo AND review_status='approved';
  IF NOT FOUND THEN RAISE EXCEPTION 'GALLERY_UNAVAILABLE' USING ERRCODE='P0002'; END IF;
  PERFORM club_private.require_visible_target(actor,uploader,'GALLERY_UNAVAILABLE','P0002');
  SELECT * INTO comment FROM club_private.gallery_comments WHERE photo_id=p_photo AND id=p_comment AND deleted_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'GALLERY_UNAVAILABLE' USING ERRCODE='P0002'; END IF;
  IF comment.author_id=actor THEN RAISE EXCEPTION 'GALLERY_ACCESS' USING ERRCODE='42501'; END IF;
  PERFORM club_private.require_visible_target(actor,comment.author_id,'GALLERY_UNAVAILABLE','P0002');

  IF p_destination='club' THEN
    INSERT INTO club_private.content_reports(club_id,reporter_id,target_kind,target_id,reason,detail,snapshot)
    VALUES(p_club,actor,'photo_comment',p_comment,p_reason,btrim(coalesce(p_detail,'')),
      jsonb_build_object('kind','photo_comment','id',p_comment,'club_id',p_club,'photo_id',p_photo,
        'author_id',comment.author_id,'body',comment.body,'created_at',comment.created_at,
        'display_name',(SELECT display_name FROM public.profiles WHERE id=comment.author_id)))
    RETURNING id INTO report;
    INSERT INTO club_private.gallery_club_evidence VALUES(report,p_photo);
  ELSE
    INSERT INTO club_private.bike_me_reports(club_id,target_kind,target_id,author_id,reporter_id,body,reason,detail,evidence_context)
    VALUES(p_club,'photo_comment',p_comment,comment.author_id,actor,comment.body,p_reason,btrim(coalesce(p_detail,'')),
      jsonb_build_array(jsonb_build_object('photo_id',p_photo,'comment_created_at',comment.created_at)))
    RETURNING id INTO report;
    INSERT INTO club_private.gallery_support_evidence VALUES(report,p_photo);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.club_post_image_read(p_club uuid, p_post uuid, p_revision uuid, p_source boolean)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  actor uuid := club_private.content_member(p_club);
  image bytea;
BEGIN
  SELECT CASE WHEN p_source IS TRUE THEN i.source_jpeg ELSE i.cropped_jpeg END INTO image
  FROM club_private.post_images i
  JOIN public.club_posts p ON p.id = i.post_id
  WHERE p.club_id = p_club AND p.id = p_post AND p.deleted_at IS NULL AND p.author_id IS NOT NULL AND i.revision = p_revision AND i.review_status = 'approved'
    AND (p_source IS NOT TRUE OR p.author_id = actor)
    AND club_private.block_visible(p.author_id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'CLUB_CONTENT_UNAVAILABLE' USING ERRCODE = 'P0002';
  END IF;
  RETURN encode(image, 'base64');
END;
$$;

CREATE OR REPLACE FUNCTION public.club_post_image_index(p_club uuid, p_posts uuid[])
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  actor uuid := club_private.content_member(p_club);
  images jsonb;
BEGIN
  IF p_posts IS NULL OR cardinality(p_posts) > 42 THEN
    RAISE EXCEPTION 'CLUB_CONTENT_INVALID' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(jsonb_object_agg(p.id, jsonb_build_object('revision', i.revision, 'frame', i.frame, 'attachment', a.id)), '{}'::jsonb)
    INTO images
  FROM public.club_posts p
  LEFT JOIN club_private.post_images i ON i.post_id = p.id AND i.review_status = 'approved'
  LEFT JOIN LATERAL (
    SELECT id FROM club_private.post_attachments WHERE post_id = p.id AND review_status = 'approved' ORDER BY created_at, id LIMIT 1
  ) a ON true
  WHERE p.club_id = p_club AND p.id = ANY(p_posts) AND p.deleted_at IS NULL AND p.author_id IS NOT NULL
    AND club_private.block_visible(p.author_id) AND (i.post_id IS NOT NULL OR a.id IS NOT NULL);
  RETURN images || '{"attachmentsSupported":true}'::jsonb;
END;
$$;

CREATE OR REPLACE FUNCTION public.club_post_attachments(p_club uuid, p_post uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM public.club_content_item(p_club, 'post', p_post);
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'width', width, 'height', height) ORDER BY created_at, id)
                   FROM club_private.post_attachments
                   WHERE post_id = p_post AND review_status = 'approved'
                     AND EXISTS (SELECT 1 FROM public.club_posts p WHERE p.id = p_post AND p.author_id IS NOT NULL)), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION public.club_post_attachment_image(p_club uuid, p_post uuid, p_photo uuid, p_thumbnail boolean)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM public.club_content_item(p_club, 'post', p_post);
  RETURN (SELECT encode(CASE WHEN p_thumbnail THEN thumbnail ELSE image END, 'base64')
          FROM club_private.post_attachments
          WHERE post_id = p_post AND id = p_photo AND review_status = 'approved'
            AND EXISTS (SELECT 1 FROM public.club_posts p WHERE p.id = p_post AND p.author_id IS NOT NULL));
END;
$$;

-- Private metadata projection. Only narrowly authorized RPCs can read it.
CREATE VIEW club_private.photo_review_items WITH (security_invoker = true) AS
  SELECT p.club_id, p.id, NULL::uuid AS post_id, 'gallery'::text AS kind, p.author_id,
         p.created_at, p.caption, p.width, p.height, p.review_status
  FROM club_private.gallery_photos p
  WHERE p.review_status <> 'approved'
  UNION ALL
  SELECT p.club_id, a.id, p.id, 'post_attachment', p.author_id,
         a.created_at, left(p.body, 280), a.width, a.height, a.review_status
  FROM club_private.post_attachments a JOIN public.club_posts p ON p.id = a.post_id
  WHERE a.review_status <> 'approved' AND p.deleted_at IS NULL AND p.author_id IS NOT NULL
  UNION ALL
  SELECT p.club_id, i.revision, p.id, 'post_image', p.author_id,
         i.review_created_at, left(p.body, 280), 960, 540, i.review_status
  FROM club_private.post_images i JOIN public.club_posts p ON p.id = i.post_id
  WHERE i.review_status <> 'approved' AND p.deleted_at IS NULL AND p.author_id IS NOT NULL;

CREATE FUNCTION club_private.require_photo_reviewer(p_club uuid, p_write boolean) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  actor uuid := club_private.require_user();
BEGIN
  PERFORM club_private.require_account_not_deleting(actor);
  actor := club_private.content_member(p_club, p_write);
  IF coalesce(club_private.role_for(p_club, actor), '') NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'GALLERY_ACCESS' USING ERRCODE = '42501';
  END IF;
  RETURN actor;
END;
$$;

CREATE FUNCTION club_private.photo_review_items_page(
  p_club uuid, p_actor uuid, p_own boolean, p_before_time timestamptz, p_before_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF num_nonnulls(p_before_time, p_before_id) NOT IN (0, 2) THEN
    RAISE EXCEPTION 'GALLERY_INPUT' USING ERRCODE = '22023';
  END IF;

  RETURN (
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', q.id, 'createdAt', q.created_at, 'caption', q.caption, 'uploader', profile.display_name,
      'own', q.author_id = p_actor, 'width', q.width, 'height', q.height,
      'kind', q.kind, 'postId', q.post_id, 'status', q.review_status
    ) ORDER BY q.created_at DESC, q.id DESC), '[]'::jsonb)
    FROM (
      SELECT * FROM club_private.photo_review_items r
      WHERE r.club_id = p_club AND (
        (p_own AND r.author_id = p_actor) OR
        (NOT p_own AND r.author_id <> p_actor AND r.review_status = 'pending'
         AND club_private.block_visible(r.author_id))
      )
        AND (p_before_id IS NULL OR (r.created_at, r.id) < (p_before_time, p_before_id))
      ORDER BY r.created_at DESC, r.id DESC
      LIMIT 25
    ) q
    LEFT JOIN public.profiles profile ON profile.id = q.author_id
  );
END;
$$;

CREATE FUNCTION public.club_gallery_review_queue(
  p_club uuid, p_before_time timestamptz DEFAULT NULL, p_before_id uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  actor uuid := club_private.require_photo_reviewer(p_club, false);
BEGIN
  RETURN jsonb_build_object(
    'role', club_private.role_for(p_club, actor),
    'items', club_private.photo_review_items_page(p_club, actor, false, p_before_time, p_before_id)
  );
END;
$$;

CREATE FUNCTION public.club_gallery_my_submissions_page(
  p_club uuid, p_before_time timestamptz DEFAULT NULL, p_before_id uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  actor uuid := club_private.content_member(p_club);
BEGIN
  RETURN jsonb_build_object(
    'items', club_private.photo_review_items_page(p_club, actor, true, p_before_time, p_before_id)
  );
END;
$$;

CREATE FUNCTION club_private.photo_review_validate_target(p_photo uuid, p_kind text, p_post uuid)
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF p_photo IS NULL OR p_kind IS NULL OR p_kind NOT IN ('gallery', 'post_attachment', 'post_image')
    OR (p_kind = 'gallery') <> (p_post IS NULL) THEN
    RAISE EXCEPTION 'GALLERY_INPUT' USING ERRCODE = '22023';
  END IF;
END;
$$;

CREATE FUNCTION club_private.photo_review_bytes(
  p_club uuid, p_photo uuid, p_thumbnail boolean, p_kind text, p_post uuid, p_actor uuid, p_own boolean
) RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  encoded bytea;
BEGIN
  PERFORM club_private.photo_review_validate_target(p_photo, p_kind, p_post);
  PERFORM 1 FROM club_private.photo_review_items r
  WHERE r.club_id = p_club AND r.id = p_photo AND r.kind = p_kind AND r.post_id IS NOT DISTINCT FROM p_post
    AND (
      (p_own AND r.author_id = p_actor) OR
      (NOT p_own AND r.author_id <> p_actor AND r.review_status = 'pending'
       AND club_private.block_visible(r.author_id))
    );
  IF NOT FOUND THEN
    RAISE EXCEPTION 'GALLERY_UNAVAILABLE' USING ERRCODE = 'P0002';
  END IF;

  CASE p_kind
    WHEN 'gallery' THEN
      SELECT CASE WHEN p_thumbnail THEN p.thumbnail ELSE i.image END INTO encoded
      FROM club_private.gallery_photos p JOIN club_private.gallery_images i
        ON i.club_id = p.club_id AND i.id = p.id
      WHERE p.club_id = p_club AND p.id = p_photo;
    WHEN 'post_attachment' THEN
      SELECT CASE WHEN p_thumbnail THEN a.thumbnail ELSE a.image END INTO encoded
      FROM club_private.post_attachments a WHERE a.post_id = p_post AND a.id = p_photo;
    WHEN 'post_image' THEN
      SELECT i.cropped_jpeg INTO encoded
      FROM club_private.post_images i WHERE i.post_id = p_post AND i.revision = p_photo;
  END CASE;
  IF encoded IS NULL THEN
    RAISE EXCEPTION 'GALLERY_UNAVAILABLE' USING ERRCODE = 'P0002';
  END IF;
  RETURN replace(encode(encoded, 'base64'), E'\n', '');
END;
$$;

CREATE FUNCTION public.club_gallery_review_image(
  p_club uuid, p_photo uuid, p_thumbnail boolean DEFAULT false,
  p_kind text DEFAULT 'gallery', p_post uuid DEFAULT NULL
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  actor uuid := club_private.require_photo_reviewer(p_club, false);
BEGIN
  RETURN club_private.photo_review_bytes(p_club, p_photo, p_thumbnail, p_kind, p_post, actor, false);
END;
$$;

CREATE FUNCTION public.club_gallery_my_submission_image(
  p_club uuid, p_photo uuid, p_thumbnail boolean DEFAULT false,
  p_kind text DEFAULT 'gallery', p_post uuid DEFAULT NULL
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  actor uuid := club_private.content_member(p_club);
BEGIN
  RETURN club_private.photo_review_bytes(p_club, p_photo, p_thumbnail, p_kind, p_post, actor, true);
END;
$$;

CREATE FUNCTION public.club_gallery_review_photo(
  p_club uuid, p_photo uuid, p_decision text, p_kind text DEFAULT 'gallery', p_post uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  actor uuid := club_private.require_photo_reviewer(p_club, true);
  author uuid;
  current_status text;
  next_status text;
BEGIN
  PERFORM club_private.photo_review_validate_target(p_photo, p_kind, p_post);
  IF p_decision IS NULL OR p_decision NOT IN ('approve', 'reject') THEN
    RAISE EXCEPTION 'GALLERY_INPUT' USING ERRCODE = '22023';
  END IF;
  next_status := CASE p_decision WHEN 'approve' THEN 'approved' ELSE 'rejected' END;

  -- Use the same club lock as uploads and role changes. Post locks also
  -- serialize with attachment changes, account erasure, and post deletion.
  IF p_kind <> 'gallery' THEN
    SELECT p.author_id INTO author FROM public.club_posts p
    WHERE p.club_id = p_club AND p.id = p_post AND p.deleted_at IS NULL AND p.author_id IS NOT NULL
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'GALLERY_UNAVAILABLE' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  CASE p_kind
    WHEN 'gallery' THEN
      SELECT p.author_id, p.review_status INTO author, current_status FROM club_private.gallery_photos p
      WHERE p.club_id = p_club AND p.id = p_photo FOR UPDATE;
    WHEN 'post_attachment' THEN
      SELECT a.review_status INTO current_status FROM club_private.post_attachments a
      WHERE a.post_id = p_post AND a.id = p_photo FOR UPDATE;
    WHEN 'post_image' THEN
      SELECT i.review_status INTO current_status FROM club_private.post_images i
      WHERE i.post_id = p_post AND i.revision = p_photo FOR UPDATE;
  END CASE;

  IF current_status IS NULL THEN
    RAISE EXCEPTION 'GALLERY_UNAVAILABLE' USING ERRCODE = 'P0002';
  END IF;
  IF author = actor THEN
    RAISE EXCEPTION 'GALLERY_ACCESS' USING ERRCODE = '42501';
  END IF;
  PERFORM club_private.require_visible_target(actor, author, 'GALLERY_UNAVAILABLE', 'P0002');
  -- Do not take the author's account advisory lock while holding club/post
  -- locks: account erasure takes those in the opposite order.
  IF EXISTS (SELECT 1 FROM club_private.account_deletions d WHERE d.user_id = author) THEN
    RAISE EXCEPTION 'GALLERY_UNAVAILABLE' USING ERRCODE = 'P0002';
  END IF;
  IF current_status = next_status THEN
    RETURN jsonb_build_object('status', current_status);
  END IF;
  IF current_status <> 'pending' THEN
    RAISE EXCEPTION 'GALLERY_CONFLICT' USING ERRCODE = 'PT409';
  END IF;

  CASE p_kind
    WHEN 'gallery' THEN
      UPDATE club_private.gallery_photos SET review_status = next_status, reviewed_at = clock_timestamp(), reviewed_by = actor
      WHERE club_id = p_club AND id = p_photo;
    WHEN 'post_attachment' THEN
      UPDATE club_private.post_attachments SET review_status = next_status, reviewed_at = clock_timestamp(), reviewed_by = actor
      WHERE post_id = p_post AND id = p_photo;
    WHEN 'post_image' THEN
      UPDATE club_private.post_images SET review_status = next_status, reviewed_at = clock_timestamp(), reviewed_by = actor
      WHERE post_id = p_post AND revision = p_photo;
  END CASE;
  RETURN jsonb_build_object('status', next_status);
END;
$$;

REVOKE ALL ON club_private.photo_review_items FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION
  club_private.reset_post_image_review(), club_private.require_photo_reviewer(uuid, boolean),
  club_private.photo_review_items_page(uuid, uuid, boolean, timestamptz, uuid),
  club_private.photo_review_validate_target(uuid, text, uuid),
  club_private.photo_review_bytes(uuid, uuid, boolean, text, uuid, uuid, boolean),
  public.club_gallery_review_queue(uuid, timestamptz, uuid),
  public.club_gallery_review_image(uuid, uuid, boolean, text, uuid),
  public.club_gallery_review_photo(uuid, uuid, text, text, uuid),
  public.club_gallery_my_submissions_page(uuid, timestamptz, uuid),
  public.club_gallery_my_submission_image(uuid, uuid, boolean, text, uuid)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION
  public.club_gallery_review_queue(uuid, timestamptz, uuid),
  public.club_gallery_review_image(uuid, uuid, boolean, text, uuid),
  public.club_gallery_review_photo(uuid, uuid, text, text, uuid),
  public.club_gallery_my_submissions_page(uuid, timestamptz, uuid),
  public.club_gallery_my_submission_image(uuid, uuid, boolean, text, uuid)
TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

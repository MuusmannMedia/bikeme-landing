import type { Locale } from "./locales";

export const clubCommunicationPrivacy: Record<Locale, { heading: string; paragraphs: string[] }> = {
  da: {
    heading: "Klubindhold, private beskeder og anmeldelser",
    paragraphs: [
      "Bike Me gemmer opslag, kommentarer, klubchat og billeder, du deler, sammen med din konto og den klub, de tilhører. Klubbilleder gennemgås af godkendte klubadministratorer, før de vises for medlemmerne.",
      "Vi behandler private beskeders indhold, afsender, modtager, tidspunkt, svar og reaktioner for at vise samtaler og håndtere ulæste beskeder. Hvis du har slået beskednotifikationer til, bruger vi dit push-token og oplysninger til at åbne samtalen. Beskedteksten følger ikke med notifikationen.",
      "Når du anmelder noget, behandler vi årsagen, eventuelle tilføjelser og relevant indhold for at undersøge anmeldelsen. En klubanmeldelse kan læses af godkendte klubmoderatorer. En fortrolig anmeldelse sendt til Bike Me behandles af Bike Me-support.",
    ],
  },
  en: {
    heading: "Club content, private messages and reports",
    paragraphs: [
      "Bike Me stores the posts, comments, club chat messages and photos you share with your account and club. Authorised club administrators review club photos before members can see them.",
      "We process private message content, sender, recipient, time, replies and reactions to display conversations and manage unread messages. If you enable message notifications, we use your push token and information to open the conversation. The notification carries no message text.",
      "When you submit a report, we process your reason, additional details and the relevant content to investigate it. Authorised club moderators can read reports sent to the club. Bike Me support handles confidential reports sent to Bike Me.",
    ],
  },
  de: {
    heading: "Clubinhalte, private Nachrichten und Meldungen",
    paragraphs: [
      "Bike Me speichert deine Beiträge, Kommentare, Clubchat-Nachrichten und Fotos zusammen mit deinem Konto und dem zugehörigen Club. Berechtigte Clubadministratoren prüfen Clubfotos vor der Freigabe für Mitglieder.",
      "Wir verarbeiten Inhalt, Absender, Empfänger, Zeitpunkt, Antworten und Reaktionen privater Nachrichten, um Unterhaltungen und ungelesene Nachrichten anzuzeigen. Bei aktivierten Benachrichtigungen verwenden wir dein Push-Token und Angaben zum Öffnen der Unterhaltung. Die Benachrichtigung enthält keinen Nachrichtentext.",
      "Bei Meldungen verarbeiten wir den Grund, zusätzliche Angaben und relevante Inhalte zur Prüfung. Berechtigte Clubmoderatoren können Meldungen an den Club lesen. Der Bike Me-Support bearbeitet vertrauliche Meldungen an Bike Me.",
    ],
  },
  es: {
    heading: "Contenido del club, mensajes privados y denuncias",
    paragraphs: [
      "Bike Me guarda las publicaciones, comentarios, mensajes del chat del club y fotos que compartes junto con tu cuenta y el club correspondiente. Los administradores autorizados del club revisan las fotos antes de que los miembros puedan verlas.",
      "Tratamos el contenido, remitente, destinatario, fecha, respuestas y reacciones de los mensajes privados para mostrar las conversaciones y gestionar los mensajes no leídos. Si activas las notificaciones, usamos tu token de notificaciones y datos para abrir la conversación. La notificación no contiene el texto del mensaje.",
      "Si envías una denuncia, tratamos el motivo, los detalles que añadas y el contenido pertinente para investigarla. Los moderadores autorizados pueden leer las denuncias que se envían al club. El equipo de asistencia de Bike Me gestiona las denuncias confidenciales que se envían a Bike Me.",
    ],
  },
  it: {
    heading: "Contenuti del club, messaggi privati e segnalazioni",
    paragraphs: [
      "Bike Me conserva i post, i commenti, i messaggi nella chat del club e le foto che condividi insieme ai dati dell’account e del club. Gli amministratori autorizzati del club esaminano le foto prima che siano visibili ai membri.",
      "Trattiamo il contenuto, il mittente, il destinatario, l’ora, le risposte e le reazioni dei messaggi privati per mostrare le conversazioni e gestire i messaggi non letti. Se attivi le notifiche dei messaggi, usiamo il token push e le informazioni per aprire la conversazione. La notifica non contiene il testo del messaggio.",
      "Quando invii una segnalazione, trattiamo il motivo, i dettagli aggiunti e il contenuto pertinente per esaminarla. I moderatori autorizzati possono leggere le segnalazioni inviate al club. L’assistenza Bike Me gestisce le segnalazioni riservate inviate a Bike Me.",
    ],
  },
  fr: {
    heading: "Contenus de club, messages privés et signalements",
    paragraphs: [
      "Bike Me conserve les publications, commentaires, messages du chat du club et photos que vous partagez, avec votre compte et le club concerné. Les administrateurs autorisés du club examinent les photos avant que les membres puissent les voir.",
      "Nous traitons le contenu, l’expéditeur, le destinataire, l’heure, les réponses et les réactions aux messages privés pour afficher les conversations et gérer les messages non lus. Si vous activez les notifications, nous utilisons un jeton push et les informations nécessaires pour ouvrir la conversation. La notification ne contient pas le texte du message.",
      "Lorsque vous effectuez un signalement, nous traitons le motif, vos précisions et le contenu concerné pour l’examiner. Les modérateurs autorisés peuvent lire les signalements adressés au club. L’assistance Bike Me traite les signalements confidentiels adressés à Bike Me.",
    ],
  },
  nl: {
    heading: "Clubinhoud, privéberichten en meldingen",
    paragraphs: [
      "Bike Me bewaart de berichten, reacties, clubchatberichten en foto’s die je deelt, samen met je account en de bijbehorende club. Bevoegde clubbeheerders beoordelen de foto’s voordat leden ze kunnen zien.",
      "We verwerken de inhoud, afzender, ontvanger, tijd, antwoorden en reacties van privéberichten om gesprekken te tonen en ongelezen berichten te beheren. Als je berichtmeldingen inschakelt, gebruiken we je push-token en gegevens om het gesprek te openen. De melding bevat de tekst van het bericht niet.",
      "Bij een melding verwerken we de reden, eventuele aanvullende informatie en de relevante inhoud om de melding te onderzoeken. Bevoegde clubmoderators kunnen meldingen lezen die aan de club zijn gericht. Bike Me-support behandelt vertrouwelijke meldingen die aan Bike Me zijn gericht.",
    ],
  },
};

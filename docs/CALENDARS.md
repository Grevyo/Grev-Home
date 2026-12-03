# Calendars

Settings → Calendars has three ways to show a calendar on the screen:

- **Connect an account** (iCloud, Google, Outlook): events can be added, changed and deleted on the screen.
- **Add a calendar link** (any iCal address): read-only.
- **Import a calendar file** (.ics) from a USB stick: read-only. Importing the same file again replaces its events.

Accounts and links update every 15 minutes and still show without internet. The sign-ins are kept in the device's own database and go
when the account's last calendar is removed.

Each calendar's colour, and whether it shows, is under 🎨 on the Calendar page.

| | Signing in | Repeating events |
| --- | --- | --- |
| iCloud | Apple Account email and an app-specific password | Read-only. New ones can be made if they are all day |
| Google | Google's page, opened on the screen | Changes apply to one date |
| Outlook | A code typed on a phone | Changes apply to one date |

iCloud needs no setup. Google and Outlook only offer sign-in to registered apps, so their buttons appear once the ids
below are in the repository's GitHub Actions secrets and a new version has been built.

## Google (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`)

1. In the [Google Cloud console](https://console.cloud.google.com/), make a project and enable the **Google Calendar API**.
2. Set up the OAuth consent screen: user type **External**, then **publish** it. Left in testing, sign-ins run out after 7 days.
3. Create an OAuth client of type **Desktop app**. Copy its id and secret.

Google warns that the app isn't verified when someone signs in: choose **Advanced**, then continue.

## Outlook (`OUTLOOK_CLIENT_ID`)

1. In the [Microsoft Entra admin centre](https://entra.microsoft.com/), open App registrations → **New registration**.
   Choose accounts in **any organisation and personal Microsoft accounts**.
2. Under Authentication, set **Allow public client flows** to Yes.
3. Under API permissions, add the Microsoft Graph delegated permission **Calendars.ReadWrite**.
4. Copy the Application (client) ID.

# Google and Microsoft accounts (optional)

Connecting an account shows its calendar events, and lets you look up a message to turn it into a task. Reading is the default. Myzone asks for permission to change events only if you switch on **Allow changes from this app**. Mail is always read-only. This works in the Windows app; synced events then reach the phone.

You sign in on Google's or Microsoft's own page in your browser. Myzone never sees the password. Access is stored with Windows encryption on your PC.

Make new registrations for Myzone. Do not reuse the ones from another app.

## Microsoft (Outlook, Microsoft 365)

1. In [Microsoft Entra](https://entra.microsoft.com), open **App registrations, New registration**. Name it Myzone and allow both organizational and personal accounts.
2. Add the platform **Mobile and desktop applications** with `http://localhost` and `http://127.0.0.1`.
3. Set **Allow public client flows** to **Yes**.
4. Under **API permissions**, add the delegated Microsoft Graph permissions `User.Read`, `offline_access` and `Calendars.Read`. Add `Mail.Read` only for mail, and `Calendars.ReadWrite` only to change events.
5. Copy the **Application (client) ID** into Myzone, **Settings, Connected calendars, Outlook**.

There is no secret to copy.

## Google

Google requires a secret. It must not be inside an app, so it is kept in your own Supabase project. Set up [cloud sync](CLOUD_SETUP.md) first.

1. In [Google Cloud](https://console.cloud.google.com), make a project called Myzone and enable the **Google Calendar API** (and the **Gmail API** only if you want mail).
2. Set up the consent screen as **External** and add your own address as a test user.
3. Create an **OAuth client ID** of type **Desktop app**.
4. Store the client in your Supabase project:

   ```
   supabase secrets set GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=...
   supabase functions deploy google-oauth --no-verify-jwt
   ```
5. Paste **only the client ID** into Myzone, **Settings, Connected calendars, Google**.

While the Google project is in testing mode, Google asks you to sign in again about every seven days.

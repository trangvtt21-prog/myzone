# Sync between your PC and phone (optional)

Myzone works fully without this. Turn it on only if you want the same data on more than one device.

**Use a new Supabase project made only for Myzone.** Do not use the My Little Progress project: the tables have the same names, and the two apps must stay separate. The setup script stops without changing anything if it finds app tables already there.

## 1. Create the project

1. In [Supabase](https://supabase.com/dashboard), choose **New project** and name it `myzone`. Pick the region closest to you, such as Singapore.
2. Open **SQL Editor**, paste all of `supabase/setup.sql`, and press **Run**.
3. Under **Authentication**, set the minimum password length to 10.
4. After the phone app has a web address, set it as the **Site URL** under **Authentication, URL Configuration**.

## 2. Connect the Windows app

1. In Supabase, copy the **Project URL** and the **publishable key**.
2. In Myzone, open **Settings, Private cloud sync**, paste both and press **Connect**.
3. Create an account, confirm the email, sign in, and press **Start**.

Never paste a key that starts with `sb_secret_`, or one called `service_role`. Myzone refuses them.

## 3. Connect the phone

Put the contents of the phone app build (`dist-pwa`) on any static web host with HTTPS. Use a new site for Myzone. Open it on the phone, add it to the Home Screen, then repeat step 2 there with the same account.

## What goes to the cloud

- Goals, tasks, habits, countdowns, notes, events and the details of library files.
- **Not** the files themselves. A file is uploaded only when you choose that one file.
- When the same item was changed on two devices, neither version is silently lost: see **Sync history**.

You can export or delete everything in the cloud from the same Settings card. Deleting there keeps the data on your device.

## Known limit

Supabase's own email service sends a password reset link, while the app asks for a 6-digit code. To reset a password inside the app, add your own email service (custom SMTP) and use the text in `supabase/templates/recovery.html`.

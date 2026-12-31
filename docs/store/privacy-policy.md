# Privacy policy for MeshRouter

Fill every `[BLANK]`, then publish. This is a draft written from the code, not legal advice.

Effective date: `[BLANK: date]`
Who runs this service: `[BLANK: legal name of the person or company that hosts the gate]` ("we")
Contact: `[BLANK: email address]`

## What MeshRouter is

The app on your iPhone, Apple Watch or Mac connects to a website with a sign-in gate that we host at
`[BLANK: your gate address]`. You sign in with Google on the website only, and connect an app with a one-time code from it. The gate passes your requests to your computers. AI agents run on those computers.

The iPhone and Mac apps can also connect straight to a computer, without our website. Nothing then passes through
us. On a local network that connection is plain HTTP, which is not encrypted.

## What we collect and why

| What | Why | How long |
|---|---|---|
| Your Google name, email address, picture link and account ID, held by Google Firebase Authentication | To sign you in on the website | Until the account is deleted |
| Your email, a fingerprint of your session key, and the times you signed in and were last active | To keep you signed in and to sign you out | A browser's session ends after 8 idle hours or 24 hours at most, a connected app's after 14 idle days or 30 days at most. It is removed at sign-out or at a later clean-up |
| The name of a connected device (the iPhone's model, or the Mac's own name) | To show it in **Devices**, where you can remove it | Until its session ends. After **Remove** or **Sign out everywhere**, 30 days more, so that the device learns it must delete its chats |
| Your IP address, as a counter key | To limit repeated requests | About one minute, removed at the next clean-up |
| Voice recordings, when you use voice typing through our website | To turn speech into text | We do not store them. See Groq below |
| Chat IDs, titles, one-line summaries, status, computer, times, AI provider and account label when you use the web or Mac app | To show your list when a computer is off | Up to 5,000 entries per person. Older entries are removed first. |

## What passes through but we do not store

Your messages, the agents' answers and your attachments pass through the gate to your computer and back.
The gate does not save them. They are saved on your computer.

## Who else receives data

- **Cloudflare** runs the gate, stores the chat list above, and sees network data, including your IP address.
- **Google** (Firebase) handles sign-in.
- **Groq** turns voice recordings into text, in the app, in the MeshRouter keyboard and on the watch. With your own
  Groq key, the recording, its words and your tone, language and word settings go straight to Groq and not through us.
  Groq says it does not keep this data by default, but may log it for up to 30 days to fix errors or investigate abuse ([Groq: your data](https://console.groq.com/docs/your-data)).
  Zero data retention for our account: `[BLANK: on or off]`. Groq gets no recording when the iPhone uses
  its speech model or Apple's built-in dictation, which run on the iPhone. If you also saved a Groq key and chose a
  tone, the words and those settings still go to Groq.
- **Hugging Face** (huggingface.co) sees your IP address when you download the speech model to the iPhone. It gets
  nothing you say.
- **Your AI providers** (for example Anthropic, OpenAI or Google) receive your messages, files and code when an
  agent runs, under the terms and privacy policy of your own account with them.
- **Websites** see your IP address when the apps load something from them directly, not through our gate. This
  can be the small icon of a site an agent visited (for github.com it comes from GitHub's file server), a picture
  or video shown in an agent's answer, content in a page an agent made, a picture or video in a pull request, an
  issue, a comment or a project file, which can come from any website its writer chose, or the profile picture of a
  person on a pull request or an issue, which comes from GitHub or the code site you use. It happens when the item
  is shown, without a tap.
  The web and Mac apps also ask Google's icon service for the icons of linked sites, which tells Google the site name.

We require Cloudflare, Google, Groq and the AI providers to protect your data at least as well as this policy says:
`[BLANK: confirm you have checked each provider's data terms]`.

## What we do not do

No advertising, no tracking across other apps or websites, no selling of data. This build of the phone and
watch apps sends no usage analytics or crash reports to us or to an outside service.

The computer server has optional usage reporting. We run our computers with it turned off:
`[BLANK: confirm yes]`.

## Data on your devices

The iPhone keeps your session, computer list, chats and drafts. The watch keeps your session, the last chat list
and your last choices. **Sign out** ends the session and removes the computer list and its chats. An iPhone that you
**Remove** does the same the next time it is online. Delete the app to remove the rest.

## Your choices

- Do not use voice typing, and no recording is sent. You can refuse microphone access in iOS Settings.
- **Devices** on the website shows every signed-in browser and connected device, and **Remove** ends one.
- **Sign out everywhere** ends all your sessions.
- To get a copy of your data, or to delete your sign-in account and saved chat list, email the contact above.
  We answer within `[BLANK: number]` days.

## Children

MeshRouter is not meant for anyone under `[BLANK: age, at least 18 if your users use Claude accounts]`.

## Changes

We will post changes here with a new date.

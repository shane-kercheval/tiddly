---
route: /privacy
title: Privacy Policy
description: How Tiddly collects, uses, and protects your personal information — what data we store, where and how it's secured, third-party services, and your GDPR/CCPA rights.
---

# Privacy Policy

Effective December 17, 2026 for accounts created on or after that date, and January 16, 2027 for accounts created before it.

## Introduction

Tiddly ("we", "our", or "us") is operated by Shane Kercheval as an individual. This Privacy Policy explains how we collect, use, and protect your personal information when you use tiddly.me, the Tiddly iOS app, or our other clients and APIs, including the Chrome extension, the `tiddly` CLI, the Model Context Protocol (MCP) servers, and the REST API (collectively, the "Service").

Information received through the Chrome extension is used in line with the Chrome Web Store User Data Policy, including its [Limited Use requirements](https://developer.chrome.com/docs/webstore/program-policies/limited-use).

An AI app you connect to the Service through the MCP servers or REST API receives the content it requests and handles it under its own privacy policy.

By using the Service, you acknowledge this Privacy Policy.

## Information We Collect

### Information You Provide

- **Account Information:** When you sign up via Clerk, we collect your email address and Clerk user ID. When you sign in with Google or Apple, Clerk also receives your name and profile picture if the sign-in provider supplies them. If you use Sign in with Apple and choose Hide My Email, Clerk receives your Apple private relay email address instead of your personal email address.
- **Bookmarks:** URLs, titles, descriptions, and page content you save
- **Notes:** Titles, descriptions, and the note content you write
- **Prompt Templates:** Names, descriptions, template bodies, and the arguments you define on them
- **Tags and Lists:** Organization metadata you create
- **Personal Access Tokens:** API tokens you generate (stored hashed)

### Automatically Collected Information

- **Usage Data:** When your items (bookmarks, notes, and prompt templates) were created, updated, and last accessed
- **AI Usage:** We record AI suggestion usage by account, including the model used, whether you supplied your own API key, call counts and costs.
- **Version History:** We record previous content and metadata, the reported source and authentication method of changes, and a partial token identifier for changes made with a Personal Access Token.
- **Authentication Data:** Login timestamps and session information (via Clerk)
- **Server Logs:** IP addresses, browser type, access times, account identifiers, and the addresses of the pages and API requests, which can include search terms (Railway infrastructure). Railway makes logs available to us for 30 days under our current plan and may retain them for longer.
- **Mobile Analytics (iOS app only):** Google Firebase Analytics receives a Firebase app instance ID, the device's identifier for vendor (not the advertising identifier), device model and operating system version, app version, usage events such as screen views, and approximate location derived from your IP address. This information is not tied to your Tiddly account. Our Google Analytics property is configured with event-data retention of 2 months and user-data retention of 14 months. Aggregated reports may be retained longer.

  In the version of the app on the App Store, analytics collection is off until you agree to it at first launch. In that version, you can turn analytics off in the app's Settings at any time, which stops future collection and clears the analytics data Firebase holds on your device. Data already sent remains subject to Google's retention settings.

  The App Store version includes no third-party crash-reporting SDK (software development kit), so we receive crash reports only through Apple from users who choose to share them with app developers. TestFlight builds distributed before the App Store release collect analytics by default and send crash reports, including diagnostic error details, to Firebase Crashlytics.

### Third-Party Content

When you add a bookmark through a client that supports metadata extraction, Tiddly can retrieve the page title, description and text from the URL you provide. We store the information you save for search, subject to your account's content limits.

### Public share links

If you create a public share link for an item, anyone with the link can view its title, description and content, including the URL for a bookmark and the name and arguments for a prompt template. The share link also exposes when the item was created and updated and whether it is archived. Signed-in Tiddly users can save an independent copy to their own accounts. The shared page does not expose your account name, email address, tags or other items unless you include that information in the shared content. Stopping sharing or deleting the item ends public access through the link, but copies other users saved remain in their accounts. Republishing an item or restoring it from Trash can reactivate its previous share link. Anyone with the link can pass it on. When anyone views a shared page, server logs record the visitor's IP address, browser type, the page address and the time, as described under "Server Logs" above. If you email us a report about a shared page, we keep your email address and report to handle it.

## How We Use Your Information

We use your data to:

- **Provide the Service:** Store, organize, and search your bookmarks, notes, and prompt templates
- **Enable Features:** Full-text search, tagging, custom lists, and public sharing when you create a share link
- **Authentication:** Verify your identity via Clerk
- **API Access:** Allow programmatic access via Personal Access Tokens
- **AI Suggestions:** Generate suggestions in response to actions you take on the website, through authorized API requests or in TestFlight builds distributed before the App Store release. For some website features, opening the relevant control can trigger a request. See "AI Features" below.
- **Improve the Service:** Understand usage patterns. We analyze iOS app analytics by installation without combining them with your name or Tiddly account.
- **Security and Support:** Keep the Service working and secure, investigate errors and abuse, enforce our Terms, and respond to support requests

## Data Storage and Security

### Where Your Data is Stored

- **Database:** PostgreSQL hosted on Railway (US servers)
- **Encryption at Rest:** Data is encrypted at storage level by Railway
- **Data Isolation:** Multi-tenant architecture keeps your private data separate from other users

The iOS app keeps local copies of your content, pending changes and account-related caches to support offline use. The website and other clients may also store account data and credentials locally on your device.

### Important Security Notes

- We do **not** use end-to-end encryption because it would prevent search functionality
- The database administrator (Shane Kercheval) has technical ability to access data through database queries
- We access your content only when you ask us to, such as in a support request; to investigate and fix a specific error, outage, or security problem; to maintain the database, such as checking that a migration worked; to review content reported to us or that we believe violates our Terms of Service; or when the law requires it. We do not read your content for any other purpose, such as product research or marketing. For information received through the Chrome extension, we read it only with your permission, to investigate security problems or abuse, or when the law requires it.

## Third-Party Services

We require service providers that process personal information on our behalf to protect it as described in this Privacy Policy and as applicable law requires. Their agreements limit their use of personal information to authorized purposes, such as providing, maintaining, and securing their services and complying with the law.

### Clerk (Authentication)

- **Purpose:** User authentication and identity management
- **Data Shared:** Email address (including an Apple private relay address if you use Hide My Email), name and profile picture where supplied, login timestamps, and your acceptance of the policies at sign-up. Clerk also records session information such as IP address, approximate location, browser and device type, including for iOS sign-ins where available. Its iOS authentication SDK may also collect diagnostic information.
- **Privacy Policy:** [clerk.com/legal/privacy](https://clerk.com/legal/privacy)

### Apple (Authentication)

- **Purpose:** Sign in with Apple. Apple operates as an independent service under its own privacy policy.
- **Data Shared:** Name where provided and email address, or a private relay email address if you choose Hide My Email, provided to Clerk to sign you in
- **Privacy Policy:** [apple.com/legal/privacy](https://www.apple.com/legal/privacy/)

### Google (Authentication)

- **Purpose:** Sign in with Google. Google operates as an independent service under its own privacy policy.
- **Data Shared:** Email address, and name and profile picture where provided, supplied to Clerk to sign you in
- **Privacy Policy:** [policies.google.com/privacy](https://policies.google.com/privacy)

### Email Hosting

Our email hosting provider operates as an independent service under its own terms. It stores the messages you send to support@tiddly.me.

### Google Firebase (Analytics, iOS app only)

- **Purpose:** Understand how people use the iOS app
- **Data Shared:** App instance and vendor identifiers, device and app information, usage events, and approximate location, as described under "Automatically Collected Information" above. TestFlight builds distributed before the App Store release collect analytics by default and send crash reports, including diagnostic error details, to Firebase Crashlytics.
- **Privacy Policy:** [policies.google.com/privacy](https://policies.google.com/privacy)
- **How Google uses this data:** [How Google uses information from sites or apps that use our services](https://policies.google.com/technologies/partner-sites)

### Railway (Hosting)

- **Purpose:** Database and application hosting
- **Data Shared:** All application data (bookmarks, notes, prompt templates, account info)
- **Privacy Policy:** [railway.app/legal/privacy](https://railway.app/legal/privacy)

### AI Providers

We use only OpenAI for AI suggestions made with our own API keys. If you supply your own API key, you can choose OpenAI, Anthropic, or Google Gemini. These providers generate the suggestions described in the "AI Features" section below. Content is sent to these providers when AI suggestions are requested on the website, through authorized API requests, or from TestFlight builds distributed before the App Store release. For some website features, opening the relevant control can trigger a request.

#### OpenAI

- **Purpose:** AI suggestions using our API key or your own
- **Data Shared:** The item you are working on and related content — see "AI Features" below
- **Privacy Policy:** [openai.com/policies/privacy-policy](https://openai.com/policies/privacy-policy)

#### Anthropic

- **Purpose:** AI suggestions using your own API key
- **Data Shared:** The item you are working on and related content — see "AI Features" below
- **Privacy Policy:** [anthropic.com/legal/privacy](https://www.anthropic.com/legal/privacy)

#### Google (Gemini)

- **Purpose:** AI suggestions using your own API key
- **Data Shared:** The item you are working on and related content — see "AI Features" below
- **Privacy Policy:** [policies.google.com/privacy](https://policies.google.com/privacy)

### Legal disclosures

We disclose personal data to authorities when required by law, such as under a valid subpoena or court order. When we find apparent child sexual exploitation that US law requires us to report, we report it and information about the account that shared it to the National Center for Missing & Exploited Children (NCMEC), which can pass the report to law enforcement.

## AI Features

AI suggestions are available on the website and through authorized API requests. TestFlight builds distributed before the App Store release also offer them. The App Store version of the iOS app does not. These features include suggested tags, metadata (titles, descriptions and prompt names), relationships between your items, and prompt arguments.

**We send content to an AI provider only in response to a suggestion request.** Tiddly does not initiate suggestion requests on a schedule or when you simply save or view an item.

On the website, some suggestions are requested when you open the relevant control, without a separate confirmation. Opening the tag control on an item or opening the linked-content control can automatically request suggestions using that item. Others run only when you invoke them directly. If your account has AI features available, no further opt-in step stands between opening one of those controls and the request being made.

**What we send.** When a suggestion is requested, we send the item being worked on — its title, URL, description, content, and, for prompt templates, its existing name — along with data related to that request:

- For **tag suggestions**, your existing tag names and how often you use each one, so suggestions reuse your vocabulary instead of inventing new tags
- For **relationship suggestions**, the titles, descriptions, internal item identifiers, and a short content excerpt from the other items being considered as matches
- For **prompt-argument suggestions**, the body of the prompt template and its existing arguments

We do not attach your email address, account identifiers or Personal Access Tokens to AI requests. If you include that information in content submitted for suggestions, it may be sent to the provider. Data is sent for the duration of the request; we do not store copies of what we send.

**Bring your own key.** If you supply your own AI provider API key, it is sent with your request and used for that request only. The AI provider handles the request under your own agreement with that provider. **Your key is never stored on our servers.** Your browser keeps the key in local storage so you can use it again without re-entering it. You can clear your key in Settings.

**About the providers.** Each provider handles data it receives under its own privacy policy, linked above. Their privacy policies describe their data handling practices, including API data retention. AI features are optional, and the rest of the Service works without them.

## Legal bases (EEA and UK users)

- **Performance of our contract with you (GDPR Article 6(1)(b)):** Provide the Service you signed up for, including your account, content, search, sharing, and AI suggestions you request.
- **Legitimate interests (Article 6(1)(f)):** Keep the Service secure and working, including server logs, investigating errors, preventing abuse and enforcing our Terms. Our legitimate interest is to run a secure, reliable service.
- **Consent (Article 6(1)(a)):** Optional analytics in the App Store version of the iOS app, which you can withdraw at any time in the app's Settings.
- **Legitimate interests (Article 6(1)(f)):** Comply with US law that applies to us, including keeping data after a report to NCMEC and answering legal requests.

## Your Rights (GDPR and UK GDPR)

If you are in the European Economic Area (EEA), United Kingdom or Switzerland, you have the following rights, subject to applicable legal conditions:

- **Access:** Request a copy of your data
- **Rectification:** Correct inaccurate data
- **Erasure:** Delete your account and its data, subject to the retention described under "Data Retention"
- **Portability:** Export your data in a machine-readable format
- **Object:** Object to processing of your data
- **Restriction:** Ask us to limit how we use your data
- **Withdraw consent:** Turn off analytics in the iOS app's Settings at any time
- **Complaint:** Lodge a complaint with the data protection authority where you live or work. In the UK, that is the Information Commissioner's Office.

To exercise these rights, contact us at [support@tiddly.me](mailto:support@tiddly.me). We respond to rights requests within one month. You can delete your account in Settings on the web or, in the version of the app on the App Store, from the app. If you delete your account from the iOS app, return to the app after completing deletion in your browser and tap "Clear this phone and sign out" to remove the account's local data from your phone. If the app still shows you as signed in, use Log Out. If you signed in with Apple, also [remove Tiddly from your Apple account](https://support.apple.com/en-us/102571).

## Your Rights (CCPA - California Users)

If you are a California resident, you have the right to:

- **Know:** What personal information we collect and how we use it
- **Delete:** Request deletion of your personal information
- **Opt-Out:** We don't sell personal information, so no opt-out is needed
- **Non-Discrimination:** We won't discriminate against you for exercising your rights

## Do Not Track

Tiddly does not use advertising trackers. Content may contain externally hosted images and links. When your device loads them, their operators may receive your IP address and other request information under their own privacy policies. Tiddly does not respond to browser Do Not Track signals.

## Data Retention

- **Active Data:** We keep your bookmarks, notes, prompt templates, and account data as long as your account is active
- **Deleted Items:** Items in Trash are permanently removed by the next daily cleanup after 30 days in Trash, or sooner if you permanently delete them yourself.
- **Account Deletion:** When you delete your account, your Clerk sign-in is deleted immediately and your account cannot be restored. Our servers begin removing the remaining account data when Clerk notifies them and complete removal from our live systems within 30 days, subject to the exceptions in this policy. We review recorded deletion delivery failures weekly and complete failed deletions by hand. Short-lived Redis records, such as AI usage buckets, expire within that window. This 30-day removal period excludes data we must keep to comply with the law. We preserve material reported to NCMEC through its CyberTipline and relevant associated information for at least one year after the report, and longer when the law requires. Our preservation process keeps a copy of the reported account's data. We then delete the preserved data. Server logs, which can contain account identifiers, are kept as described under "Server Logs" above.

  We keep our sign-in provider's identifier for the deleted account for 30 days from when we process the deletion signal to block reuse of the deleted sign-in, and remove it within the following day.

  Database backups that contain removed data expire within 89 days after the data is removed from the live database (up to 119 days after account deletion for data removed within the 30-day period).

## Children's Privacy

The Service is not for anyone under 18. We do not knowingly collect personal data from anyone under 18. If we learn that we have collected personal data from someone under 18, we will delete their account and its data promptly, as described under "Data Retention". Parents or guardians can contact us at [support@tiddly.me](mailto:support@tiddly.me).

## International Data Transfers

We are based in the United States and store and process your data there. When we send personal data to service providers, we rely on the safeguards in their data processing terms, such as the EU-US Data Privacy Framework or the European Commission's standard contractual clauses.

## Changes to This Policy

We may update this Privacy Policy from time to time. We will notify you of changes by:

- Updating the "Last Updated" date
- Sending an email to your registered address (for material changes)
- Posting the change in the [Changelog](https://tiddly.me/changelog)

## Self-Hosting

If you self-host Tiddly, this Privacy Policy does not apply. You are responsible for your own data handling practices.

## Contact Us

If you have questions about this Privacy Policy, contact:

- **Name:** Shane Kercheval
- **Email:** [support@tiddly.me](mailto:support@tiddly.me)
- **GitHub:** [github.com/shane-kercheval/tiddly](https://github.com/shane-kercheval/tiddly)

## Data Controller (GDPR)

For GDPR purposes, the data controller is:

- **Entity:** Shane Kercheval (Individual)
- **Operating:** Tiddly
- **Location:** West Richland, WA, USA
- **Email:** [support@tiddly.me](mailto:support@tiddly.me)

---

*By using Tiddly, you acknowledge that you have read and understood this Privacy Policy.*

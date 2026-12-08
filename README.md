# Welcome to your Expo app 👋

This is an [Expo](https://expo.dev) project created with [`create-expo-app`](https://www.npmjs.com/package/create-expo-app).

## Get started

1. Install dependencies

   ```bash
   npm install
   ```

2. Start the app

   ```bash
   npx expo start
   ```

In the output, you'll find options to open the app in a

- [development build](https://docs.expo.dev/develop/development-builds/introduction/)
- [Android emulator](https://docs.expo.dev/workflow/android-studio-emulator/)
- [iOS simulator](https://docs.expo.dev/workflow/ios-simulator/)
- [Expo Go](https://expo.dev/go), a limited sandbox for trying out app development with Expo

You can start developing by editing the files inside the **app** directory. This project uses [file-based routing](https://docs.expo.dev/router/introduction).

## Get a fresh project

When you're ready, run:

```bash
npm run reset-project
```

This command will move the starter code to the **app-example** directory and create a blank **app** directory where you can start developing.

## Learn more

To learn more about developing your project with Expo, look at the following resources:

- [Expo documentation](https://docs.expo.dev/): Learn fundamentals, or go into advanced topics with our [guides](https://docs.expo.dev/guides).
- [Learn Expo tutorial](https://docs.expo.dev/tutorial/introduction/): Follow a step-by-step tutorial where you'll create a project that runs on Android, iOS, and the web.

## AI monitoring

On the Pulse website, sign in with the verified admin account and select **AI monitoring** from the account menu, or open `/admin/ai-monitor`. Review event extraction, venue lookup and duplicate matching over the last 24 hours or 7 days. The dashboard shows the latest 200 recorded attempts per step, including latency, reported token usage, and categorized failures. Filters apply to those loaded attempts.

Use the **Decision result** filter to find **Duplicate found** (the model matched an existing listing) or **No location found** (the venue lookup completed without a location). Lookup errors are separate and can be found under **Outcome → Failed**.

Use **Review choices** on a recent attempt to see the model's decisions with context: an extracted event's dates, category and classification; a venue suggestion; or a duplicate match and the candidate listings. Mark each choice **Yes** or **No**; a No requires a correction. Reviews can be edited and are stored separately from telemetry in `_aiFeedback`, along with the reviewed example, so the 14-day telemetry cleanup does not erase feedback. The dashboard currently shows reviews when opening a recent attempt; it does not browse the archived feedback collection. Reviews don’t modify events, prompts, or model behavior.

Monitoring starts when the instrumented functions are deployed; it does not backfill previous runs. Decision summaries are recorded only for new attempts on versions that support review, with at most 60 choices per attempt. Monitoring records completed model operations, not cache hits, deterministic pipeline steps, or work terminated before it could report. Provider SDK retries may be part of one recorded attempt. Telemetry is best-effort and never causes the pipeline to fail. The callables require a verified admin account, and clients can't access the monitoring or review documents directly. The monitor stores compact choice summaries and public listing context, not raw prompts, scraped pages, full responses, or raw provider errors. Daily cleanup removes monitoring records older than 14 days.

The full rollout includes the web Hosting build and these Firebase functions: `getAiMonitor`, `getAiDecisions`, `saveAiFeedback`, `dailyScrape`, `scrapeNow`, `ingestPoshEvents`, `replayStage`, `pipelineWrite`, and `dailyCleanup`. If the original monitor is already deployed, `dailyCleanup` does not need to be redeployed for feedback alone. No Firestore rules or index deployment is required.

## Join the community

Join our community of developers creating universal apps.

- [Expo on GitHub](https://github.com/expo/expo): View our open source platform and contribute.
- [Discord community](https://chat.expo.dev): Chat with Expo users and ask questions.

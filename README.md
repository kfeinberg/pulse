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

Monitoring starts when the instrumented functions are deployed; it does not backfill previous runs. It records completed model operations, not cache hits, deterministic pipeline steps, or work terminated before it could report. Provider SDK retries may be part of one recorded attempt. Telemetry is best-effort and never causes the pipeline to fail. The callable checks verified admin access before reading Firestore, and the clients can't read the monitoring documents directly. No prompts, model responses, event contents, or raw provider errors are stored by the monitor. Daily cleanup removes monitoring records older than 14 days.

The rollout includes the web Hosting build and these Firebase functions: `getAiMonitor`, `dailyScrape`, `scrapeNow`, `ingestPoshEvents`, `replayStage`, `pipelineWrite`, and `dailyCleanup`. No Firestore rules or index deployment is required.

## Join the community

Join our community of developers creating universal apps.

- [Expo on GitHub](https://github.com/expo/expo): View our open source platform and contribute.
- [Discord community](https://chat.expo.dev): Chat with Expo users and ask questions.

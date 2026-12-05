import type { CapacitorConfig } from "@capacitor/cli";
const config: CapacitorConfig = {
  appId: "com.telitesystems.crm",
  appName: "Telite CRM",
  webDir: "dist",
  loggingBehavior: "none",
  server: { androidScheme: "https", cleartext: false },
  android: { allowMixedContent: false },
  plugins: {
    LocalNotifications: { smallIcon: "ic_stat_telite" },
    CapacitorHttp: { enabled: false },
    SplashScreen: { launchAutoHide: true },
  },
};
export default config;

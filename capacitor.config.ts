import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.chenaxo.monthlyincomemanager',
  appName: 'Monthly Income Manager',
  webDir: 'dist',
  plugins: {
    Keyboard: {
      // Resize the native WebView when the iOS keyboard opens so content
      // behind the keyboard remains reachable by normal touch scrolling.
      resize: 'native'
    }
  }
};

export default config;

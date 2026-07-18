import { Component, type ErrorInfo, type ReactNode } from "react";
import { Linking, Platform, Pressable, StyleSheet, View } from "react-native";
import * as SplashScreen from "expo-splash-screen";
import { Text } from "./LocalizedText";
import { F } from "../lib/fonts";
import {
  fetchLivePublicStatus,
  liveStatusHeadline,
  submitAppErrorReport,
  type LivePublicStatus,
} from "../lib/appErrorReport";
import { getStoreUpdateUrl } from "../lib/storeUrls";

const STATUS_PAGE_URL = "https://fitfo.app/status";

interface RootErrorBoundaryProps {
  children: ReactNode;
  userId?: string | null;
  userEmail?: string | null;
  userName?: string | null;
}

interface RootErrorBoundaryState {
  error: Error | null;
  liveStatus: LivePublicStatus | null;
  notifying: boolean;
  notified: boolean;
}

export class RootErrorBoundary extends Component<
  RootErrorBoundaryProps,
  RootErrorBoundaryState
> {
  state: RootErrorBoundaryState = {
    error: null,
    liveStatus: null,
    notifying: false,
    notified: false,
  };

  static getDerivedStateFromError(error: Error): Partial<RootErrorBoundaryState> {
    return { error, notified: false, notifying: false };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Fitfo root render error", error.message, error, info.componentStack);
    // Don't leave users staring at the black native splash after a crash.
    void SplashScreen.hideAsync().catch(() => undefined);
    void this.loadLiveStatus();
  }

  private loadLiveStatus = async () => {
    const liveStatus = await fetchLivePublicStatus();
    if (liveStatus) {
      this.setState({ liveStatus });
    }
  };

  private handleRetry = () => {
    this.setState({ error: null, notifying: false });
  };

  private handleRetryAndNotify = async () => {
    const { error } = this.state;
    if (!error || this.state.notifying) return;

    this.setState({ notifying: true });
    await submitAppErrorReport({
      errorType: "root_render_error",
      errorMessage: error.message,
      errorStack: error.stack ?? null,
      userId: this.props.userId ?? null,
      userEmail: this.props.userEmail ?? null,
      userName: this.props.userName ?? null,
      notifySupport: true,
    });
    this.setState({ notifying: false, notified: true, error: null });
  };

  private openStatusPage = () => {
    void Linking.openURL(this.state.liveStatus?.status_url || STATUS_PAGE_URL);
  };

  private openAppUpdate = () => {
    const platform = Platform.OS === "android" ? "android" : "ios";
    void Linking.openURL(getStoreUpdateUrl(platform));
  };

  render() {
    if (this.state.error) {
      const status = this.state.liveStatus?.overall_status;
      return (
        <View style={styles.container}>
          <Text style={styles.title}>Something went wrong</Text>
          <Text style={styles.body}>
            FitFo hit an unexpected error while loading. Try again, or update to the
            latest version of the app. That often fixes it.
          </Text>

          <Pressable
            accessibilityRole="button"
            onPress={this.openStatusPage}
            style={({ pressed }) => [
              styles.statusLink,
              pressed ? styles.buttonPressed : null,
            ]}
          >
            <Text style={styles.statusLinkLabel}>System status</Text>
            <Text style={styles.statusLinkValue}>
              {status ? liveStatusHeadline(status) : "Check fitfo.app/status"}
            </Text>
          </Pressable>

          <View style={styles.actions}>
            <Pressable
              accessibilityRole="button"
              onPress={this.handleRetry}
              disabled={this.state.notifying}
              style={({ pressed }) => [
                styles.button,
                pressed ? styles.buttonPressed : null,
                this.state.notifying ? styles.buttonDisabled : null,
              ]}
            >
              <Text style={styles.buttonText}>Retry</Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              onPress={this.openAppUpdate}
              disabled={this.state.notifying}
              style={({ pressed }) => [
                styles.secondaryButton,
                pressed ? styles.buttonPressed : null,
                this.state.notifying ? styles.buttonDisabled : null,
              ]}
            >
              <Text style={styles.secondaryButtonText}>Update app</Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              onPress={() => void this.handleRetryAndNotify()}
              disabled={this.state.notifying}
              style={({ pressed }) => [
                styles.secondaryButton,
                pressed ? styles.buttonPressed : null,
                this.state.notifying ? styles.buttonDisabled : null,
              ]}
            >
              <Text style={styles.secondaryButtonText}>
                {this.state.notifying
                  ? "Notifying support…"
                  : "Retry and notify support"}
              </Text>
            </Pressable>
          </View>

          {this.state.notified ? (
            <Text style={styles.confirmation}>
              Support has been notified automatically. Retrying now…
            </Text>
          ) : (
            <Text style={styles.hint}>
              Still stuck after updating? Notify support sends device, app version, and
              area automatically.
            </Text>
          )}
        </View>
      );
    }

    return this.props.children;
  }
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#080808",
    paddingHorizontal: 28,
    gap: 14,
  },
  title: {
    color: "#FFF8F5",
    fontFamily: F.bold,
    fontSize: 22,
    textAlign: "center",
  },
  body: {
    color: "#C4B8B2",
    fontFamily: F.medium,
    fontSize: 15,
    lineHeight: 22,
    textAlign: "center",
    maxWidth: 320,
  },
  statusLink: {
    marginTop: 4,
    width: "100%",
    maxWidth: 320,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255, 111, 34, 0.35)",
    backgroundColor: "rgba(255, 111, 34, 0.08)",
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 4,
  },
  statusLinkLabel: {
    color: "#FF9A5C",
    fontFamily: F.bold,
    fontSize: 11,
    letterSpacing: 1.2,
    textTransform: "uppercase",
  },
  statusLinkValue: {
    color: "#FFF8F5",
    fontFamily: F.semiBold,
    fontSize: 15,
  },
  actions: {
    marginTop: 8,
    width: "100%",
    maxWidth: 320,
    gap: 10,
  },
  button: {
    minHeight: 48,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 20,
    backgroundColor: "#FF6F22",
  },
  secondaryButton: {
    minHeight: 48,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 20,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.14)",
    backgroundColor: "rgba(255, 255, 255, 0.04)",
  },
  buttonPressed: {
    opacity: 0.9,
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  buttonText: {
    color: "#151515",
    fontFamily: F.bold,
    fontSize: 16,
  },
  secondaryButtonText: {
    color: "#FFF8F5",
    fontFamily: F.bold,
    fontSize: 15,
    textAlign: "center",
  },
  hint: {
    color: "#8E8278",
    fontFamily: F.medium,
    fontSize: 12,
    lineHeight: 18,
    textAlign: "center",
    maxWidth: 300,
  },
  confirmation: {
    color: "#7FD99A",
    fontFamily: F.medium,
    fontSize: 13,
    textAlign: "center",
    maxWidth: 300,
  },
});

import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Location from "expo-location";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { WebView, type WebViewMessageEvent, type WebViewNavigation } from "react-native-webview";
import { GEO_SHIM, deliveryScript, parseGeoRequest, type GeoDelivery } from "./src/geo-bridge";
import { cleanCode, handoffRequest } from "./src/handoff";
import { defaultServerUrl, isSameOrigin, normalizeServerUrl } from "./src/server-url";

// Loadlane on the phone (ADR 0030): the Loadlane web app in a WebView, so everything the project can do
// is here, plus a location bridge for the driver page. The app holds no data and no logic of its own.

const STORAGE_KEY = "loadlane.serverUrl";
const COLORS = {
  background: "#101214",
  card: "#1a1d20",
  text: "#f4f5f2",
  muted: "#9ca0a4",
  accent: "#f2d12b",
  accentText: "#15130a",
  danger: "#ff8a80",
};

type Screen =
  | { name: "loading" }
  | { name: "setup"; message?: string }
  | { name: "web"; url: string; failed?: boolean };

export default function App() {
  const [screen, setScreen] = useState<Screen>({ name: "loading" });

  useEffect(() => {
    void (async () => {
      let saved: string | null = null;
      try {
        saved = await AsyncStorage.getItem(STORAGE_KEY);
      } catch {
        saved = null;
      }
      const url =
        (saved ? normalizeServerUrl(saved) : null) ??
        defaultServerUrl(process.env["EXPO_PUBLIC_LOADLANE_URL"]);
      setScreen(url ? { name: "web", url } : { name: "setup" });
    })();
  }, []);

  const open = useCallback(async (input: string) => {
    const url = normalizeServerUrl(input);
    if (!url) {
      setScreen({
        name: "setup",
        message: "That is not a web address. Example: 192.168.2.250:3000",
      });
      return;
    }
    try {
      await AsyncStorage.setItem(STORAGE_KEY, url);
    } catch {
      // Not saving only means the address must be typed again next time.
    }
    setScreen({ name: "web", url });
  }, []);

  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <SafeAreaView style={styles.root} edges={["top", "left", "right"]}>
        {screen.name === "loading" ? (
          <View style={styles.center}>
            <ActivityIndicator color={COLORS.accent} />
          </View>
        ) : screen.name === "setup" ? (
          <Setup message={screen.message} initial="" onOpen={open} />
        ) : (
          <Browser url={screen.url} onChangeServer={() => setScreen({ name: "setup" })} />
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

function Setup({
  message,
  initial,
  onOpen,
}: {
  message?: string | undefined;
  initial: string;
  onOpen: (input: string) => void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <View style={styles.setup}>
      <Text style={styles.title}>Loadlane</Text>
      <Text style={styles.body}>
        Enter the address of your Loadlane server. During development this is your laptop on the
        same Wi-Fi, for example 192.168.2.250:3000. The start script prints it.
      </Text>
      {message ? <Text style={styles.error}>{message}</Text> : null}
      <TextInput
        style={styles.input}
        value={value}
        onChangeText={setValue}
        placeholder="192.168.2.250:3000"
        placeholderTextColor={COLORS.muted}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        returnKeyType="go"
        onSubmitEditing={() => onOpen(value)}
        accessibilityLabel="Server address"
      />
      <Pressable style={styles.primary} onPress={() => onOpen(value)} accessibilityRole="button">
        <Text style={styles.primaryText}>Open Loadlane</Text>
      </Pressable>
    </View>
  );
}

function Browser({ url, onChangeServer }: { url: string; onChangeServer: () => void }) {
  const webView = useRef<ComponentRef<typeof WebView>>(null);
  const subscriptions = useRef(new Map<number, Location.LocationSubscription>());
  const [canGoBack, setCanGoBack] = useState(false);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  // Open at first: a new phone is not signed in, and the sign-in page cannot return to this phone.
  const [codeOpen, setCodeOpen] = useState(true);
  const [codeText, setCodeText] = useState("");
  const [codeError, setCodeError] = useState<string | null>(null);
  // Set when a code was typed: the WebView then posts it once to sign this phone in (ADR 0031).
  const [handoff, setHandoff] = useState<string | null>(null);
  const source = useMemo(
    () => (handoff ? handoffRequest(url, handoff) : { uri: url }),
    [handoff, url],
  );

  const submitCode = useCallback(() => {
    const code = cleanCode(codeText);
    if (!code) {
      setCodeError("That is not a code. It has ten letters and digits, like ABCDE-FGHJK.");
      return;
    }
    setCodeError(null);
    setCodeText("");
    setCodeOpen(false);
    setHandoff(code);
  }, [codeText]);

  const stopAll = useCallback(() => {
    for (const subscription of subscriptions.current.values()) subscription.remove();
    subscriptions.current.clear();
  }, []);
  useEffect(() => stopAll, [stopAll]);

  const deliver = useCallback((delivery: GeoDelivery) => {
    webView.current?.injectJavaScript(deliveryScript(delivery));
  }, []);

  // The page asks for the location only after the person agreed on the consent screen; this is the moment
  // the phone asks for permission. Only pages of the Loadlane server are answered, never a login page.
  const onMessage = useCallback(
    (event: WebViewMessageEvent) => {
      if (!isSameOrigin(event.nativeEvent.url, url)) return;
      const request = parseGeoRequest(event.nativeEvent.data);
      if (!request) return;
      if (request.type === "geo:clear") {
        subscriptions.current.get(request.id)?.remove();
        subscriptions.current.delete(request.id);
        return;
      }
      void (async () => {
        const permission = await Location.requestForegroundPermissionsAsync();
        if (!permission.granted) {
          deliver({
            id: request.id,
            kind: "error",
            code: 1,
            message: "Location permission denied",
          });
          return;
        }
        const options = {
          accuracy: request.high ? Location.Accuracy.Highest : Location.Accuracy.Balanced,
        };
        const toPosition = (location: Location.LocationObject) => ({
          latitude: location.coords.latitude,
          longitude: location.coords.longitude,
          accuracy: location.coords.accuracy,
          timestamp: location.timestamp,
        });
        try {
          if (request.type === "geo:once") {
            const location = await Location.getCurrentPositionAsync(options);
            deliver({ id: request.id, kind: "position", position: toPosition(location) });
          } else {
            const subscription = await Location.watchPositionAsync(
              { ...options, distanceInterval: 5 },
              (location) =>
                deliver({ id: request.id, kind: "position", position: toPosition(location) }),
            );
            subscriptions.current.get(request.id)?.remove();
            subscriptions.current.set(request.id, subscription);
          }
        } catch {
          deliver({ id: request.id, kind: "error", code: 2, message: "Position unavailable" });
        }
      })();
    },
    [deliver, url],
  );

  if (failed) {
    return (
      <View style={styles.setup}>
        <Text style={styles.title}>Cannot reach Loadlane</Text>
        <Text style={styles.body}>{url}</Text>
        <Text style={styles.body}>
          Check that the server is running on your laptop, that the phone is on the same Wi-Fi, and
          that Windows allows port 3000 (the start script prints the command). If you allowed the
          local network for Expo Go just now, try again.
        </Text>
        <Pressable
          style={styles.primary}
          onPress={() => {
            setFailed(false);
            setLoading(true);
          }}
          accessibilityRole="button"
        >
          <Text style={styles.primaryText}>Try again</Text>
        </Pressable>
        <Pressable style={styles.secondary} onPress={onChangeServer} accessibilityRole="button">
          <Text style={styles.secondaryText}>Change server</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <WebView
        ref={webView}
        source={source}
        style={styles.web}
        originWhitelist={["http://*", "https://*"]}
        injectedJavaScriptBeforeContentLoaded={GEO_SHIM}
        onMessage={onMessage}
        onLoadStart={() => {
          setLoading(true);
          stopAll();
        }}
        onLoadEnd={() => setLoading(false)}
        onNavigationStateChange={(state: WebViewNavigation) => setCanGoBack(state.canGoBack)}
        onError={() => setFailed(true)}
        sharedCookiesEnabled
        pullToRefreshEnabled
        allowsBackForwardNavigationGestures
        allowsInlineMediaPlayback
        applicationNameForUserAgent="LoadlaneMobile/0.1"
        setSupportMultipleWindows={false}
      />
      {loading ? (
        <View style={styles.loading} pointerEvents="none">
          <ActivityIndicator color={COLORS.accent} />
        </View>
      ) : null}
      {codeOpen ? (
        <View style={styles.codeBox}>
          <Text style={styles.body}>
            On your computer: sign in at http://localhost:3000, open the page "Phone" (/phone),
            choose Dispatcher (opens the dashboard) or Driver (opens the driver app for one
            transport) and create a code. Type it here. It works once, for two minutes.
          </Text>
          {codeError ? <Text style={styles.error}>{codeError}</Text> : null}
          <TextInput
            style={styles.input}
            value={codeText}
            onChangeText={setCodeText}
            placeholder="ABCDE-FGHJK"
            placeholderTextColor={COLORS.muted}
            autoCapitalize="characters"
            autoCorrect={false}
            returnKeyType="go"
            onSubmitEditing={submitCode}
            accessibilityLabel="Sign-in code"
          />
          <Pressable style={styles.primary} onPress={submitCode} accessibilityRole="button">
            <Text style={styles.primaryText}>Sign in with code</Text>
          </Pressable>
        </View>
      ) : null}
      <View style={styles.bar}>
        <BarButton label="Code" onPress={() => setCodeOpen((open) => !open)} />
        <BarButton label="Back" disabled={!canGoBack} onPress={() => webView.current?.goBack()} />
        <BarButton
          label="Home"
          onPress={() =>
            webView.current?.injectJavaScript(`window.location.href=${JSON.stringify(url)};true;`)
          }
        />
        <BarButton label="Reload" onPress={() => webView.current?.reload()} />
        <BarButton label="Server" onPress={onChangeServer} />
      </View>
    </View>
  );
}

function BarButton({
  label,
  onPress,
  disabled,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={[styles.barButton, disabled ? styles.barButtonOff : null]}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <Text style={styles.barText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: COLORS.background },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  web: { flex: 1, backgroundColor: COLORS.background },
  loading: { position: "absolute", top: 12, right: 12 },
  setup: { flex: 1, padding: 24, justifyContent: "center", gap: 16 },
  title: { color: COLORS.text, fontSize: 28, fontWeight: "700" },
  body: { color: COLORS.muted, fontSize: 15, lineHeight: 22 },
  error: { color: COLORS.danger, fontSize: 15 },
  input: {
    backgroundColor: COLORS.card,
    color: COLORS.text,
    borderRadius: 999,
    paddingHorizontal: 20,
    paddingVertical: 14,
    fontSize: 17,
  },
  primary: {
    backgroundColor: COLORS.accent,
    borderRadius: 999,
    paddingVertical: 15,
    alignItems: "center",
  },
  primaryText: { color: COLORS.accentText, fontSize: 17, fontWeight: "700" },
  secondary: { borderRadius: 999, paddingVertical: 15, alignItems: "center" },
  secondaryText: { color: COLORS.text, fontSize: 16 },
  codeBox: { backgroundColor: COLORS.card, padding: 16, gap: 12 },
  bar: {
    flexDirection: "row",
    backgroundColor: COLORS.card,
    borderTopColor: "rgba(255,255,255,0.1)",
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingBottom: 8,
  },
  barButton: { flex: 1, alignItems: "center", paddingVertical: 12 },
  barButtonOff: { opacity: 0.35 },
  barText: { color: COLORS.text, fontSize: 14, fontWeight: "600" },
});

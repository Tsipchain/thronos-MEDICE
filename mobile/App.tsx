import React, { useContext, useEffect } from "react";
import { ActivityIndicator, View } from "react-native";
import { NavigationContainer } from "@react-navigation/native";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import messaging from "@react-native-firebase/messaging";
import { BLEProvider } from "./context/BLEContext";
import { APIContext, APIProvider } from "./context/APIContext";
import DashboardScreen from "./screens/DashboardScreen";
import FeverHistoryScreen from "./screens/FeverHistoryScreen";
import SettingsScreen from "./screens/SettingsScreen";
import AuthScreen from "./screens/AuthScreen";
import { registerFCMToken } from "./services/api";

const Tab = createBottomTabNavigator();

function AppContent() {
  const { authReady, guardian, patient, token } = useContext(APIContext);

  useEffect(() => {
    if (!patient?.id || !token) return;
    let unsubscribe = () => {};
    const setup = async () => {
      try {
        const status = await messaging().requestPermission();
        const enabled = status === messaging.AuthorizationStatus.AUTHORIZED || status === messaging.AuthorizationStatus.PROVISIONAL;
        if (enabled) await registerFCMToken(await messaging().getToken());
        unsubscribe = messaging().onMessage(async () => {});
      } catch {
        // Push notifications are optional; the account and BLE paths remain usable without FCM.
      }
    };
    void setup();
    return () => unsubscribe();
  }, [patient?.id, token]);

  if (!authReady) return <View style={{ flex: 1, justifyContent: "center", alignItems: "center" }}><ActivityIndicator size="large" /></View>;
  if (!guardian || !token || !patient) return <AuthScreen />;

  return <NavigationContainer>
    <Tab.Navigator>
      <Tab.Screen name="Dashboard" component={DashboardScreen} />
      <Tab.Screen name="Ιστορικό" component={FeverHistoryScreen} />
      <Tab.Screen name="Ρυθμίσεις" component={SettingsScreen} />
    </Tab.Navigator>
  </NavigationContainer>;
}

export default function App() {
  return <APIProvider><BLEProvider><AppContent /></BLEProvider></APIProvider>;
}

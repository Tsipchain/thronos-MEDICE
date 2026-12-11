import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";

const TOKEN_KEY = "medice_access_token";

/** Read the token from OS-secure storage, migrating older AsyncStorage sessions once. */
export async function readAccessToken(): Promise<string | null> {
  const [secureToken, legacyToken] = await Promise.all([
    SecureStore.getItemAsync(TOKEN_KEY),
    AsyncStorage.getItem(TOKEN_KEY),
  ]);

  if (secureToken) {
    if (legacyToken) await AsyncStorage.removeItem(TOKEN_KEY);
    return secureToken;
  }
  if (!legacyToken) return null;

  await SecureStore.setItemAsync(TOKEN_KEY, legacyToken);
  await AsyncStorage.removeItem(TOKEN_KEY);
  return legacyToken;
}

export const saveAccessToken = (token: string) => SecureStore.setItemAsync(TOKEN_KEY, token);
export const clearAccessToken = () => SecureStore.deleteItemAsync(TOKEN_KEY);

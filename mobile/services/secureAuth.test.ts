import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import { clearAccessToken, readAccessToken, saveAccessToken } from "./secureAuth";

jest.mock("@react-native-async-storage/async-storage", () => ({
  getItem: jest.fn(),
  removeItem: jest.fn(),
}));
jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

const asyncStorage = jest.mocked(AsyncStorage);
const secureStore = jest.mocked(SecureStore);

describe("secure access-token storage", () => {
  beforeEach(() => jest.clearAllMocks());

  it("moves a legacy AsyncStorage token to secure storage before deleting it", async () => {
    secureStore.getItemAsync.mockResolvedValue(null);
    asyncStorage.getItem.mockResolvedValue("legacy-token");
    secureStore.setItemAsync.mockResolvedValue();
    asyncStorage.removeItem.mockResolvedValue();

    await expect(readAccessToken()).resolves.toBe("legacy-token");
    expect(secureStore.setItemAsync).toHaveBeenCalledWith("medice_access_token", "legacy-token");
    expect(asyncStorage.removeItem).toHaveBeenCalledWith("medice_access_token");
  });

  it("keeps the secure token and removes any older duplicate", async () => {
    secureStore.getItemAsync.mockResolvedValue("secure-token");
    asyncStorage.getItem.mockResolvedValue("stale-legacy-token");
    asyncStorage.removeItem.mockResolvedValue();

    await expect(readAccessToken()).resolves.toBe("secure-token");
    expect(secureStore.setItemAsync).not.toHaveBeenCalled();
    expect(asyncStorage.removeItem).toHaveBeenCalledWith("medice_access_token");
  });

  it("uses SecureStore for save and sign-out", async () => {
    secureStore.setItemAsync.mockResolvedValue();
    secureStore.deleteItemAsync.mockResolvedValue();

    await saveAccessToken("new-token");
    await clearAccessToken();

    expect(secureStore.setItemAsync).toHaveBeenCalledWith("medice_access_token", "new-token");
    expect(secureStore.deleteItemAsync).toHaveBeenCalledWith("medice_access_token");
  });
});

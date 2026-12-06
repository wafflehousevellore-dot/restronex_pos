import * as SecureStore from "expo-secure-store";
import AsyncStorage from "@react-native-async-storage/async-storage";

const TENANT_KEY = "restronex_active_tenant_id";
const OUTLET_KEY = "restronex_active_outlet_id";

export const clerkTokenCache = {
  async getToken(key: string) {
    try {
      return await SecureStore.getItemAsync(key);
    } catch {
      return null;
    }
  },
  async saveToken(key: string, value: string) {
    try {
      await SecureStore.setItemAsync(key, value);
    } catch {
      // ignore on unsupported environments
    }
  },
};

export async function getStoredTenantId(): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(TENANT_KEY);
  } catch {
    return null;
  }
}

export async function setStoredTenantId(tenantId: string | null): Promise<void> {
  try {
    if (tenantId) await SecureStore.setItemAsync(TENANT_KEY, tenantId);
    else await SecureStore.deleteItemAsync(TENANT_KEY);
  } catch {
    // ignore
  }
}

export async function getStoredOutletId(): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(OUTLET_KEY);
  } catch {
    return null;
  }
}

export async function setStoredOutletId(outletId: string | null): Promise<void> {
  try {
    if (outletId) await SecureStore.setItemAsync(OUTLET_KEY, outletId);
    else await SecureStore.deleteItemAsync(OUTLET_KEY);
  } catch {
    // ignore
  }
}

export async function getCachedJson<T>(key: string): Promise<T | null> {
  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export async function setCachedJson(key: string, value: unknown): Promise<void> {
  try {
    await AsyncStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore
  }
}

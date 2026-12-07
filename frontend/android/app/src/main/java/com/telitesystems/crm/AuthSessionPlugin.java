package com.telitesystems.crm;

import android.content.Context;
import com.aparajita.capacitor.securestorage.SecureStorage;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginHandle;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.security.KeyStore;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Exact-key adapter for the pinned AES-GCM / Android Keystore storage engine. */
@CapacitorPlugin(name = "AuthSession")
public class AuthSessionPlugin extends Plugin {
    private static final String PREFS = "WSSecureStorageSharedPreferences";
    private static final String KEY = "capacitor-storage_telite.auth.refresh";
    // A slow Keystore provider must not block Capacitor's shared plugin handler
    // (camera, location and other plugins). One queue preserves write/remove order
    // across WebView and Activity recreation within this process.
    private static final ExecutorService STORAGE = Executors.newSingleThreadExecutor(runnable -> {
        Thread thread = new Thread(runnable, "telite-encrypted-session");
        thread.setDaemon(true);
        return thread;
    });

    private SecureStorage engine() {
        PluginHandle handle = getBridge().getPlugin("SecureStorage");
        if (handle == null || !(handle.getInstance() instanceof SecureStorage))
            throw new IllegalStateException("Encrypted storage plugin unavailable");
        return (SecureStorage) handle.getInstance();
    }

    private boolean validKey(PluginCall call) {
        if (KEY.equals(call.getString("prefixedKey"))) return true;
        call.reject("Invalid session storage key.");
        return false;
    }

    @PluginMethod
    public void hasSession(PluginCall call) {
        STORAGE.execute(() -> {
            try {
                JSObject result = new JSObject();
                result.put("present", getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).contains(KEY));
                call.resolve(result);
            } catch (Exception error) { call.reject("Could not check saved session."); }
        });
    }

    @PluginMethod
    public void getSession(PluginCall call) {
        if (!validKey(call)) return;
        STORAGE.execute(() -> {
            try { engine().internalGetItem(call); }
            catch (Exception error) { call.reject("Could not read saved session."); }
        });
    }

    @PluginMethod
    public void setSession(PluginCall call) {
        if (!validKey(call)) return;
        STORAGE.execute(() -> {
            try { engine().internalSetItem(call); }
            catch (Exception error) { call.reject("Could not save session."); }
        });
    }

    @PluginMethod
    public void clearSession(PluginCall call) {
        STORAGE.execute(() -> {
            try {
                // Remove ciphertext even if an invalidated Keystore alias is gone.
                if (!getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(KEY).commit()) {
                    call.reject("Could not remove the saved session.");
                    return;
                }
                KeyStore store = KeyStore.getInstance("AndroidKeyStore");
                store.load(null);
                if (store.containsAlias(KEY)) store.deleteEntry(KEY);
                call.resolve();
            } catch (Exception error) { call.reject("Could not reset the session encryption key."); }
        });
    }
}

package com.telitesystems.crm;

import android.content.Context;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.security.KeyStore;

/** Presence and exact-key recovery for the pinned encrypted-storage plugin. */
@CapacitorPlugin(name = "AuthSession")
public class AuthSessionPlugin extends Plugin {
    private static final String PREFS = "WSSecureStorageSharedPreferences";
    private static final String KEY = "capacitor-storage_telite.auth.refresh";

    @PluginMethod
    public void hasSession(PluginCall call) {
        JSObject result = new JSObject();
        result.put("present", getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).contains(KEY));
        call.resolve(result);
    }

    @PluginMethod
    public void clearSession(PluginCall call) {
        // Remove ciphertext even when a device lock change has removed its alias.
        if (!getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(KEY).commit()) {
            call.reject("Could not remove the saved session.");
            return;
        }
        try {
            KeyStore store = KeyStore.getInstance("AndroidKeyStore");
            store.load(null);
            if (store.containsAlias(KEY)) store.deleteEntry(KEY);
            call.resolve();
        } catch (Exception error) {
            call.reject("Could not reset the session encryption key.");
        }
    }
}

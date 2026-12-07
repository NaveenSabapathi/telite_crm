package com.telitesystems.crm;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
public class MainActivity extends BridgeActivity {
    @Override public void onCreate(Bundle savedInstanceState) {
        java.io.File[] abandoned = getCacheDir().listFiles((dir, name) -> name.startsWith("attendance-") && name.endsWith(".jpg"));
        if (abandoned != null) for (java.io.File file : abandoned) file.delete();
        registerPlugin(FrontCameraPlugin.class);
        registerPlugin(AuthSessionPlugin.class);
        super.onCreate(savedInstanceState);
    }
}

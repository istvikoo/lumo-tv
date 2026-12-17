package app.lumo.tv;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ExternalPlayerPlugin.class);
        registerPlugin(StatsDevicePlugin.class);
        registerPlugin(UpdaterPlugin.class);
        registerPlugin(LumoProxyPlugin.class);
        super.onCreate(savedInstanceState);
    }
}

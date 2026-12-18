package com.pedroamkopp.dedobol;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.Plugin;

import java.util.Collections;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(android.os.Bundle savedInstanceState) {
        registerPlugins(Collections.<Class<? extends Plugin>>singletonList(NearbyPlugin.class));
        super.onCreate(savedInstanceState);
    }
}

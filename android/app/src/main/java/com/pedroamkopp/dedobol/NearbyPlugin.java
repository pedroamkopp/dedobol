package com.pedroamkopp.dedobol;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.android.gms.nearby.Nearby;
import com.google.android.gms.nearby.connection.AdvertisingOptions;
import com.google.android.gms.nearby.connection.ConnectionInfo;
import com.google.android.gms.nearby.connection.ConnectionLifecycleCallback;
import com.google.android.gms.nearby.connection.ConnectionResolution;
import com.google.android.gms.nearby.connection.ConnectionsClient;
import com.google.android.gms.nearby.connection.DiscoveredEndpointInfo;
import com.google.android.gms.nearby.connection.DiscoveryOptions;
import com.google.android.gms.nearby.connection.EndpointDiscoveryCallback;
import com.google.android.gms.nearby.connection.Payload;
import com.google.android.gms.nearby.connection.PayloadCallback;
import com.google.android.gms.nearby.connection.PayloadTransferUpdate;
import com.google.android.gms.nearby.connection.Strategy;

import java.nio.charset.StandardCharsets;

@CapacitorPlugin(
    name = "Nearby",
    permissions = {
        @Permission(
            alias = "nearbyModern",
            strings = {
                Manifest.permission.BLUETOOTH_CONNECT,
                Manifest.permission.BLUETOOTH_ADVERTISE,
                Manifest.permission.BLUETOOTH_SCAN,
                Manifest.permission.NEARBY_WIFI_DEVICES
            }
        ),
        @Permission(
            alias = "nearbyBluetooth",
            strings = {
                Manifest.permission.BLUETOOTH_CONNECT,
                Manifest.permission.BLUETOOTH_ADVERTISE,
                Manifest.permission.BLUETOOTH_SCAN
            }
        ),
        @Permission(alias = "nearbyLegacy", strings = { Manifest.permission.ACCESS_FINE_LOCATION })
    }
)
public class NearbyPlugin extends Plugin {

    private static final String SERVICE_ID = "com.pedroamkopp.dedobol.NEARBY";

    private ConnectionsClient client;
    private String endpointId;
    private String localName = "Dedobol";
    private boolean host;

    private final PayloadCallback payloadCallback = new PayloadCallback() {
        @Override
        public void onPayloadReceived(String endpoint, Payload payload) {
            byte[] bytes = payload.asBytes();
            if (bytes == null) return;
            JSObject event = new JSObject();
            event.put("message", new String(bytes, StandardCharsets.UTF_8));
            notifyListeners("message", event);
        }

        @Override
        public void onPayloadTransferUpdate(String endpoint, PayloadTransferUpdate update) {
            // Mensagens são curtas; não há progresso útil para reportar.
        }
    };

    private final ConnectionLifecycleCallback lifecycleCallback = new ConnectionLifecycleCallback() {
        @Override
        public void onConnectionInitiated(String endpoint, ConnectionInfo info) {
            if (endpointId != null) {
                getClient().rejectConnection(endpoint);
                return;
            }
            getClient().acceptConnection(endpoint, payloadCallback)
                .addOnFailureListener(error -> notifyError(error.getMessage()));
        }

        @Override
        public void onConnectionResult(String endpoint, ConnectionResolution result) {
            if (result.getStatus().isSuccess()) {
                endpointId = endpoint;
                JSObject event = new JSObject();
                event.put("host", host);
                notifyListeners("peerConnected", event);
            } else {
                endpointId = null;
                String message = result.getStatus().getStatusMessage();
                notifyError(message != null ? message : "Falha ao conectar.");
            }
        }

        @Override
        public void onDisconnected(String endpoint) {
            if (endpoint.equals(endpointId)) endpointId = null;
            notifyListeners("peerDisconnected", new JSObject());
        }
    };

    private final EndpointDiscoveryCallback discoveryCallback = new EndpointDiscoveryCallback() {
        @Override
        public void onEndpointFound(String endpoint, DiscoveredEndpointInfo info) {
            if (endpointId != null) return;
            getClient().requestConnection(localName, endpoint, lifecycleCallback)
                .addOnFailureListener(error -> notifyError(error.getMessage()));
        }

        @Override
        public void onEndpointLost(String endpoint) {
            // O adversário pode reaparecer; nada a fazer além de continuar descobrindo.
        }
    };

    private ConnectionsClient getClient() {
        if (client == null) client = Nearby.getConnectionsClient(getContext());
        return client;
    }

    private boolean granted(String permission) {
        return ContextCompat.checkSelfPermission(getContext(), permission) == PackageManager.PERMISSION_GRANTED;
    }

    private boolean hasCurrentPermissions() {
        if (Build.VERSION.SDK_INT >= 33) {
            return granted(Manifest.permission.BLUETOOTH_CONNECT)
                && granted(Manifest.permission.BLUETOOTH_ADVERTISE)
                && granted(Manifest.permission.BLUETOOTH_SCAN)
                && granted(Manifest.permission.NEARBY_WIFI_DEVICES);
        }
        if (Build.VERSION.SDK_INT >= 31) {
            return granted(Manifest.permission.BLUETOOTH_CONNECT)
                && granted(Manifest.permission.BLUETOOTH_ADVERTISE)
                && granted(Manifest.permission.BLUETOOTH_SCAN);
        }
        return granted(Manifest.permission.ACCESS_FINE_LOCATION);
    }

    private void notifyError(String message) {
        JSObject event = new JSObject();
        event.put("message", message != null ? message : "Erro na conexão por proximidade.");
        notifyListeners("error", event);
    }

    @PluginMethod
    public void start(PluginCall call) {
        host = Boolean.TRUE.equals(call.getBoolean("host", false));
        localName = call.getString("name", "Dedobol");
        if (hasCurrentPermissions()) {
            startInternal(call);
            return;
        }
        if (Build.VERSION.SDK_INT >= 33) {
            requestPermissionForAlias("nearbyModern", call, "permissionCallback");
        } else if (Build.VERSION.SDK_INT >= 31) {
            requestPermissionForAlias("nearbyBluetooth", call, "permissionCallback");
        } else {
            requestPermissionForAlias("nearbyLegacy", call, "permissionCallback");
        }
    }

    @PermissionCallback
    public void permissionCallback(PluginCall call) {
        startInternal(call);
    }

    private void startInternal(PluginCall call) {
        stopInternal();
        ConnectionsClient connections = getClient();
        if (host) {
            AdvertisingOptions options = new AdvertisingOptions.Builder()
                .setStrategy(Strategy.P2P_CLUSTER)
                .build();
            connections.startAdvertising(localName, SERVICE_ID, lifecycleCallback, options)
                .addOnSuccessListener(ignored -> call.resolve())
                .addOnFailureListener(error -> call.reject(error.getMessage()));
        } else {
            DiscoveryOptions options = new DiscoveryOptions.Builder()
                .setStrategy(Strategy.P2P_CLUSTER)
                .build();
            connections.startDiscovery(SERVICE_ID, discoveryCallback, options)
                .addOnSuccessListener(ignored -> call.resolve())
                .addOnFailureListener(error -> call.reject(error.getMessage()));
        }
    }

    @PluginMethod
    public void send(PluginCall call) {
        String message = call.getString("message");
        if (message == null) {
            call.reject("Mensagem vazia.");
            return;
        }
        if (endpointId == null) {
            call.reject("Nenhum adversário conectado.");
            return;
        }
        getClient().sendPayload(endpointId, Payload.fromBytes(message.getBytes(StandardCharsets.UTF_8)))
            .addOnSuccessListener(ignored -> call.resolve())
            .addOnFailureListener(error -> call.reject(error.getMessage()));
    }

    @PluginMethod
    public void stop(PluginCall call) {
        stopInternal();
        call.resolve();
    }

    private void stopInternal() {
        try { getClient().stopAllEndpoints(); } catch (Exception ignored) {}
        try { getClient().stopAdvertising(); } catch (Exception ignored) {}
        try { getClient().stopDiscovery(); } catch (Exception ignored) {}
        endpointId = null;
    }

    @Override
    protected void handleOnDestroy() {
        stopInternal();
        super.handleOnDestroy();
    }
}

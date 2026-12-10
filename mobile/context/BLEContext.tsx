import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import { BleManager, Device } from "react-native-ble-plx";
import { Buffer } from "buffer";
import { APIContext } from "./APIContext";
import { connectThermoDOC } from "../services/thermodoc";
import { connectGenialT31 } from "../services/genial-t31";

const TEMP_SERVICE_UUID = "4fafc201-1fb5-459e-8fcc-c5c9c331914b";
const TEMP_CHAR_UUID = "beb5483e-36e1-4688-b7f5-ea07361b26a8";
const VITAL_CHAR_UUID = "beb5483e-36e1-4688-b7f5-ea07361b26aa";
const PROV_CHAR_UUID = "beb5483e-36e1-4688-b7f5-ea07361b26ab";

export type DeviceType = "ThronomedICE" | "ThermoDOC" | "GenialT31";
export type BLEState = "idle" | "scanning" | "connecting" | "paired" | "provisioning" | "syncing" | "error";
export const BLEContext = createContext<any>({});

export function BLEProvider({ children }: { children: React.ReactNode }) {
  const manager = useRef(new BleManager()).current;
  const deviceRef = useRef<Device | null>(null);
  const linkedPatientId = useRef<number | null>(null);
  const [bleState, setBleState] = useState<BLEState>("idle");
  const [deviceType, setDeviceType] = useState<DeviceType>("ThronomedICE");
  const [temperature, setTemperature] = useState<number | null>(null);
  const [spo2, setSpo2] = useState<number | null>(null);
  const [bpm, setBpm] = useState<number | null>(null);
  const [systolic, setSystolic] = useState<number | null>(null);
  const [diastolic, setDiastolic] = useState<number | null>(null);
  const [bpValid, setBpValid] = useState(false);
  const [batteryLevel, setBatteryLevel] = useState<number | null>(null);
  const [signalStrength, setSignalStrength] = useState<number | null>(null);
  const [lastSyncTime, setLastSyncTime] = useState<Date | null>(null);
  const [pendingReadings, setPendingReadings] = useState<any[]>([]);
  const { postReading, patient, token, registerDevice } = useContext(APIContext);

  const connected = bleState === "paired" || bleState === "syncing";
  const scanning = bleState === "scanning" || bleState === "connecting";

  useEffect(() => () => { manager.destroy(); }, [manager]);

  useEffect(() => {
    if (linkedPatientId.current !== null && (!token || linkedPatientId.current !== patient?.id)) {
      const connectedDevice = deviceRef.current;
      deviceRef.current = null;
      linkedPatientId.current = null;
      setPendingReadings([]);
      setBleState("idle");
      void connectedDevice?.cancelConnection().catch(() => {});
    }
  }, [patient?.id, token]);

  const addPendingReading = (reading: any) => {
    if (!token || !patient?.id || linkedPatientId.current !== patient.id || !deviceRef.current || !Number.isFinite(reading.temperature)) return;
    const item = {
      local_id: String(Date.now()) + "-" + Math.random().toString(36).slice(2, 8),
      patient_id: String(patient.id),
      device_id: reading.device_id || deviceRef.current?.id || "unknown-ble-device",
      temperature: reading.temperature,
      spo2: reading.spo2 > 0 ? reading.spo2 : undefined,
      bpm: reading.bpm > 0 ? Math.round(reading.bpm) : undefined,
      systolic: reading.systolic > 0 ? Math.round(reading.systolic) : undefined,
      diastolic: reading.diastolic > 0 ? Math.round(reading.diastolic) : undefined,
      spo2_valid: reading.spo2 > 0,
      bpm_valid: reading.bpm > 0,
      bp_valid: !!reading.bp_valid,
      timestamp: new Date().toISOString(),
    };
    setPendingReadings((prev) => [...prev, item]);
    void postReading(item).then((ok: boolean) => {
      if (ok) {
        setLastSyncTime(new Date());
        setPendingReadings((prev) => prev.filter((row) => row.local_id !== item.local_id));
      }
    });
  };

  const syncBufferedReadings = async () => {
    if (!token || !patient?.id || pendingReadings.length === 0) return;
    setBleState("syncing");
    const sent: string[] = [];
    try {
      for (const reading of pendingReadings) {
        if (await postReading(reading)) sent.push(reading.local_id);
      }
      if (sent.length) {
        setLastSyncTime(new Date());
        setPendingReadings((prev) => prev.filter((item) => !sent.includes(item.local_id)));
      }
    } finally {
      setBleState(deviceRef.current ? "paired" : "idle");
    }
  };

  const connectThronomedICE = () => {
    manager.startDeviceScan(null, { allowDuplicates: false }, async (err, device) => {
      if (err) { setBleState("error"); return; }
      if (!device || device.name !== "ThronomedICE") return;
      manager.stopDeviceScan();
      try {
        const connectedDevice = await device.connect();
        await connectedDevice.discoverAllServicesAndCharacteristics();
        deviceRef.current = connectedDevice;
        linkedPatientId.current = patient.id;
        setBleState("paired");
        void registerDevice({ patient_id: patient.id, device_id: connectedDevice.id, device_type: "ThronomedICE", model: connectedDevice.name || "ThronomedICE", connection_mode: "ble" }).catch(() => {});
        connectedDevice.onDisconnected(() => {
          deviceRef.current = null;
          linkedPatientId.current = null;
          setBleState("idle");
        });

        connectedDevice.monitorCharacteristicForService(TEMP_SERVICE_UUID, TEMP_CHAR_UUID, (error, characteristic) => {
          if (error || !characteristic?.value) return;
          try {
            const json = JSON.parse(Buffer.from(characteristic.value, "base64").toString("utf8"));
            const temp = Number(json.temperature);
            const currentSpo2 = Number(json.spo2 ?? -1);
            const currentBpm = Number(json.bpm ?? -1);
            const sys = Number(json.systolic ?? -1);
            const dia = Number(json.diastolic ?? -1);
            const validBp = !!json.bp_valid && sys > 0 && dia > 0;
            if (!Number.isFinite(temp)) return;
            setTemperature(temp);
            if (currentSpo2 > 0) setSpo2(currentSpo2);
            if (currentBpm > 0) setBpm(currentBpm);
            if (validBp) { setSystolic(sys); setDiastolic(dia); setBpValid(true); }
            addPendingReading({ temperature: temp, spo2: currentSpo2, bpm: currentBpm, systolic: sys, diastolic: dia, bp_valid: validBp });
          } catch { setBleState("error"); }
        });

        connectedDevice.monitorCharacteristicForService(TEMP_SERVICE_UUID, VITAL_CHAR_UUID, (error, characteristic) => {
          if (error || !characteristic?.value) return;
          try {
            const json = JSON.parse(Buffer.from(characteristic.value, "base64").toString("utf8"));
            if (json.spo2 > 0) setSpo2(json.spo2);
            if (json.bpm > 0) setBpm(json.bpm);
          } catch { /* ignore malformed ancillary data */ }
        });
      } catch { setBleState("error"); }
    });
    setTimeout(() => manager.stopDeviceScan(), 15000);
  };

  const connect = async () => {
    if (!token || !patient?.id) { setBleState("error"); return; }
    setBleState("scanning");
    if (deviceType === "ThermoDOC") {
      await connectThermoDOC(manager,
        (tempC) => { setTemperature(tempC); addPendingReading({ temperature: tempC }); },
        (device) => { deviceRef.current = device; linkedPatientId.current = patient.id; setBleState("paired"); void registerDevice({ patient_id: patient.id, device_id: device.id, device_type: "ThermoDOC", model: device.name || "ThermoDOC", connection_mode: "ble" }).catch(() => {}); },
        () => { deviceRef.current = null; linkedPatientId.current = null; setBleState("idle"); },
        () => setBleState("error"));
    } else if (deviceType === "GenialT31") {
      await connectGenialT31(manager,
        (tempC) => { setTemperature(tempC); addPendingReading({ temperature: tempC }); },
        (device) => { deviceRef.current = device; linkedPatientId.current = patient.id; setBleState("paired"); void registerDevice({ patient_id: patient.id, device_id: device.id, device_type: "GenialT31", model: device.name || "Genial T31", connection_mode: "ble" }).catch(() => {}); },
        () => { deviceRef.current = null; linkedPatientId.current = null; setBleState("idle"); },
        () => setBleState("error"));
    } else {
      connectThronomedICE();
    }
  };

  const disconnect = async () => {
    await deviceRef.current?.cancelConnection().catch(() => {});
    deviceRef.current = null;
    linkedPatientId.current = null;
    setBleState("idle");
    setTemperature(null); setSpo2(null); setBpm(null); setSystolic(null); setDiastolic(null);
    setBpValid(false); setBatteryLevel(null); setSignalStrength(null);
    setPendingReadings([]);
  };

  const provision = async (newPatientId: string, ssid: string, pass: string) => {
    const device = deviceRef.current;
    if (!device || !connected) throw new Error("Not connected");
    const payload = JSON.stringify({ patient_id: newPatientId, ssid, pass });
    const encoded = Buffer.from(payload).toString("base64");
    await device.writeCharacteristicWithResponseForService(TEMP_SERVICE_UUID, PROV_CHAR_UUID, encoded);
  };

  return <BLEContext.Provider value={{
    bleState, connected, scanning, deviceType, setDeviceType,
    temperature, spo2, bpm, systolic, diastolic, bpValid, batteryLevel, signalStrength,
    lastSyncTime, pendingReadings, connect, disconnect, provision, syncBufferedReadings,
  }}>{children}</BLEContext.Provider>;
}

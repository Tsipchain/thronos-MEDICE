import { postDeviceHeartbeat, postReading, registerDevice } from './api';
import { Capacitor } from '@capacitor/core';
import { BleClient, ScanMode } from '@capacitor-community/bluetooth-le';

const HTS = '00001809-0000-1000-8000-00805f9b34fb';
const TEMP_MEAS = '00002a1c-0000-1000-8000-00805f9b34fb';
const BATT_SVC = '0000180f-0000-1000-8000-00805f9b34fb';
const BATT_LVL = '00002a19-0000-1000-8000-00805f9b34fb';
const THRONOMEDICE_SVC = '4fafc201-1fb5-459e-8fcc-c5c9c331914b';
const THRONOMEDICE_TEMP = 'beb5483e-36e1-4688-b7f5-ea07361b26a8';
const GENIAL_T31_NAME = 'genial t31';

export type BleDevice = { deviceId: string; name?: string; uuids?: string[]; profile?: string; note?: string };

function requireNativeBle() {
  if (typeof window === 'undefined' || !Capacitor.isNativePlatform()) {
    throw new Error('Η σύνδεση Bluetooth απαιτεί την εγκατεστημένη εφαρμογή ThronomedICE. Το PWA σε browser δεν παρέχει σταθερή πρόσβαση BLE, ειδικά στο iPhone.');
  }
}

function normalizeUuid(uuid: string) {
  const clean = uuid.toLowerCase();
  return clean.length === 4 ? `0000${clean}-0000-1000-8000-00805f9b34fb` : clean;
}

export async function scanDevices(): Promise<BleDevice[]> {
  requireNativeBle();
  await BleClient.initialize();
  const found = new Map<string, BleDevice>();
  await BleClient.requestLEScan({ services: [], allowDuplicates: false, scanMode: ScanMode.SCAN_MODE_BALANCED }, result => {
    const device = result?.device;
    if (!device?.deviceId) return;
    found.set(device.deviceId, {
      deviceId: device.deviceId,
      name: device.name || result.localName || 'Bluetooth device',
      uuids: result.uuids || [],
    });
  });
  await new Promise(resolve => setTimeout(resolve, 6000));
  await BleClient.stopLEScan();
  return [...found.values()];
}

export async function connectDevice(deviceId: string) {
  requireNativeBle();
  await BleClient.connect(deviceId);
  return { status: 'connected', deviceId };
}

export async function disconnectDevice(deviceId: string) {
  if (!deviceId || typeof window === 'undefined' || !Capacitor.isNativePlatform()) return;
  await BleClient.disconnect(deviceId).catch(() => {});
}

export async function discoverDeviceProfile(deviceId: string, deviceName = '') {
  requireNativeBle();
  const services = await BleClient.getServices(deviceId);
  const uuids: string[] = services.map(service => normalizeUuid(service.uuid || ''));
  let temperatureService: string | null = null;
  let temperatureCharacteristic: string | null = null;
  for (const service of services) {
    const chars = service.characteristics || [];
    const measurement = chars.find(characteristic => {
      const uuid = normalizeUuid(characteristic.uuid || '');
      return uuid === TEMP_MEAS || uuid === THRONOMEDICE_TEMP ||
        (deviceName.toLowerCase().includes(GENIAL_T31_NAME) && uuid.includes('temp'));
    });
    if (measurement) {
      temperatureService = normalizeUuid(service.uuid || '');
      temperatureCharacteristic = normalizeUuid(measurement.uuid || '');
    }
  }
  const isThronomedICE = uuids.includes(THRONOMEDICE_SVC) && temperatureCharacteristic === THRONOMEDICE_TEMP;
  const isStandardThermometer = uuids.includes(HTS) && temperatureCharacteristic === TEMP_MEAS;
  const isGenialT31 = deviceName.toLowerCase().includes(GENIAL_T31_NAME) && !!temperatureCharacteristic;
  const isThermoDoc = /thermodoc/i.test(deviceName) && uuids.includes(HTS) && temperatureCharacteristic === TEMP_MEAS;
  const profile = isThronomedICE ? 'thronomedice-json'
    : isGenialT31 ? 'genial-t31-temperature'
      : isThermoDoc ? 'thermodoc-ieee11073'
        : isStandardThermometer ? 'standard_health_thermometer'
          : 'unsupported_ble';
  return { profile, serviceUuids: uuids, temperatureService, temperatureCharacteristic };
}

function signed(value: number, bits: number) {
  return value & (1 << (bits - 1)) ? value - (1 << bits) : value;
}

function parseIeee11073(dataView: DataView) {
  const flags = dataView.getUint8(0);
  const fahrenheit = (flags & 1) !== 0;
  const mantissa = signed(dataView.getUint8(1) | (dataView.getUint8(2) << 8) | (dataView.getUint8(3) << 16), 24);
  const exponent = signed(dataView.getUint8(4), 8);
  const raw = mantissa * Math.pow(10, exponent);
  const temperature = fahrenheit ? (raw - 32) * 5 / 9 : raw;
  if (!Number.isFinite(temperature) || temperature < 25 || temperature > 45) throw new Error('The thermometer returned an invalid temperature value.');
  return temperature;
}

function base64Bytes(value: string) {
  return Uint8Array.from(atob(value), character => character.charCodeAt(0));
}

function bytesFromValue(value: DataView | Uint8Array | string): Uint8Array {
  if (typeof value === 'string') return base64Bytes(value);
  if (value instanceof DataView) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  return value;
}

function parseGenialT31(data: Uint8Array): number {
  if (data.length >= 5) return parseIeee11073(new DataView(data.buffer, data.byteOffset, data.byteLength));
  if (data.length === 2) return (data[0] | (data[1] << 8)) / 100;
  if (data.length === 1) return data[0];
  throw new Error('Η συσκευή Genial T31 επέστρεψε άγνωστη μορφή μέτρησης.');
}

export async function readBatteryLevel(deviceId: string) {
  requireNativeBle();
  const result = await BleClient.read(deviceId, BATT_SVC, BATT_LVL).catch(() => null);
  return result?.getUint8(0) ?? null;
}

async function saveReading(patientId: number, deviceId: string, reading: any) {
  await postReading({
    patient_id: String(patientId),
    device_id: deviceId,
    temperature: reading.temperature,
    spo2: reading.spo2 > 0 ? reading.spo2 : undefined,
    bpm: reading.bpm > 0 ? Math.round(reading.bpm) : undefined,
    systolic: reading.systolic > 0 ? Math.round(reading.systolic) : undefined,
    diastolic: reading.diastolic > 0 ? Math.round(reading.diastolic) : undefined,
    spo2_valid: reading.spo2 > 0,
    bpm_valid: reading.bpm > 0,
    bp_valid: !!reading.bp_valid,
    timestamp: new Date().toISOString(),
  });
  const battery = await readBatteryLevel(deviceId).catch(() => null);
  if (battery !== null) await postDeviceHeartbeat(deviceId, { battery_level: battery }).catch(() => null);
}

export async function subscribeTemperature(
  deviceId: string,
  deviceName: string,
  patientId: number,
  onReading: (value: any) => void,
  profile?: any,
) {
  requireNativeBle();
  const discovered = profile ? (typeof profile === 'string' ? { profile } : profile) : await discoverDeviceProfile(deviceId, deviceName);
  if (!['thronomedice-json', 'standard_health_thermometer', 'thermodoc-ieee11073', 'genial-t31-temperature'].includes(discovered.profile)) {
    throw new Error('Η συσκευή δεν εκθέτει ακόμη υποστηριζόμενο προφίλ μέτρησης. Δεν θα αποθηκευτούν δεδομένα μέχρι να προστεθεί ο πραγματικός αποκωδικοποιητής της.');
  }
  const isThronomedICE = discovered.profile === 'thronomedice-json';
  const service = isThronomedICE ? THRONOMEDICE_SVC : (discovered.temperatureService || HTS);
  const characteristic = isThronomedICE ? THRONOMEDICE_TEMP : (discovered.temperatureCharacteristic || TEMP_MEAS);

  await BleClient.startNotifications(deviceId, service, characteristic, async value => {
    try {
      if (!value) return;
      let reading: any;
      if (isThronomedICE) {
        const bytes = bytesFromValue(value);
        const json = JSON.parse(new TextDecoder().decode(bytes));
        reading = {
          temperature: Number(json.temperature), spo2: Number(json.spo2 || 0), bpm: Number(json.bpm || 0),
          systolic: Number(json.systolic || 0), diastolic: Number(json.diastolic || 0), bp_valid: !!json.bp_valid,
        };
      } else {
        const bytes = bytesFromValue(value);
        const parsed = discovered.profile === 'genial-t31-temperature'
          ? parseGenialT31(bytes)
          : parseIeee11073(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength));
        reading = { temperature: parsed };
      }
      if (!Number.isFinite(reading.temperature) || reading.temperature < 25 || reading.temperature > 45) throw new Error('Invalid temperature measurement.');
      await saveReading(patientId, deviceId, reading);
      onReading({ ...reading, source: 'bluetooth' });
    } catch (error: any) {
      onReading({ source: 'bluetooth', error: error?.message || 'Could not read the device value.' });
    }
  });
  return async () => {
    await BleClient.stopNotifications(deviceId, service, characteristic).catch(() => {});
  };
}

export async function provisionDevice(config: any) {
  return registerDevice(config);
}

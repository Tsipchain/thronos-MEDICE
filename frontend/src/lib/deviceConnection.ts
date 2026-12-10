import { postDeviceHeartbeat, postReading, registerDevice } from './api';

const HTS = '00001809-0000-1000-8000-00805f9b34fb';
const TEMP_MEAS = '00002a1c-0000-1000-8000-00805f9b34fb';
const BATT_SVC = '0000180f-0000-1000-8000-00805f9b34fb';
const BATT_LVL = '00002a19-0000-1000-8000-00805f9b34fb';
const THRONOMEDICE_SVC = '4fafc201-1fb5-459e-8fcc-c5c9c331914b';
const THRONOMEDICE_TEMP = 'beb5483e-36e1-4688-b7f5-ea07361b26a8';

export type BleDevice = { deviceId: string; name?: string; uuids?: string[]; profile?: string; note?: string };

function bluetoothPlugin(): any | null {
  if (typeof window === 'undefined') return null;
  return (window as any).Capacitor?.Plugins?.BluetoothLe ?? null;
}

function normalizeUuid(uuid: string) {
  const clean = uuid.toLowerCase();
  return clean.length === 4 ? `0000${clean}-0000-1000-8000-00805f9b34fb` : clean;
}

export async function scanDevices(): Promise<BleDevice[]> {
  const plugin = bluetoothPlugin();
  if (!plugin) throw new Error('Για Bluetooth απαιτείται η εγκατεστημένη εφαρμογή ThronomedICE για Android ή iOS. Το πρόγραμμα περιήγησης δεν υποστηρίζει αυτή τη σύνδεση.');
  await plugin.initialize();
  const found = new Map<string, BleDevice>();
  await plugin.requestLEScan({ services: [] }, (result: any) => {
    const device = result?.device;
    if (!device?.deviceId) return;
    found.set(device.deviceId, {
      deviceId: device.deviceId,
      name: device.name || result.name || 'Bluetooth device',
      uuids: result.uuids || [],
    });
  });
  await new Promise(resolve => setTimeout(resolve, 6000));
  await plugin.stopLEScan();
  return [...found.values()];
}

export async function connectDevice(deviceId: string) {
  const plugin = bluetoothPlugin();
  if (!plugin) throw new Error('Bluetooth is available in the installed Android/iOS application.');
  await plugin.connect({ deviceId });
  return { status: 'connected', deviceId };
}

export async function disconnectDevice(deviceId: string) {
  const plugin = bluetoothPlugin();
  if (!plugin || !deviceId) return;
  await plugin.disconnect({ deviceId }).catch(() => {});
}

export async function discoverDeviceProfile(deviceId: string, deviceName = '') {
  const plugin = bluetoothPlugin();
  if (!plugin) throw new Error('Bluetooth is available in the installed Android/iOS application.');
  const response = await plugin.discoverServices({ deviceId });
  const services = response?.services || [];
  const uuids: string[] = services.map((service: any) => normalizeUuid(service.uuid || ''));
  let temperatureService: string | null = null;
  let temperatureCharacteristic: string | null = null;
  for (const service of services) {
    const chars = service.characteristics || [];
    const measurement = chars.find((characteristic: any) => {
      const uuid = normalizeUuid(characteristic.uuid || '');
      return uuid === TEMP_MEAS || uuid === THRONOMEDICE_TEMP;
    });
    if (measurement) {
      temperatureService = normalizeUuid(service.uuid || '');
      temperatureCharacteristic = normalizeUuid(measurement.uuid || '');
    }
  }
  const isThronomedICE = uuids.includes(THRONOMEDICE_SVC) && temperatureCharacteristic === THRONOMEDICE_TEMP;
  const isStandardThermometer = uuids.includes(HTS) && temperatureCharacteristic === TEMP_MEAS;
  const profile = isThronomedICE ? 'thronomedice-json' : isStandardThermometer ? 'standard_health_thermometer' : 'unsupported_ble';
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

export async function readBatteryLevel(deviceId: string) {
  const plugin = bluetoothPlugin();
  const result = await plugin?.read({ deviceId, service: BATT_SVC, characteristic: BATT_LVL });
  if (!result?.value) return null;
  return base64Bytes(result.value)[0] ?? null;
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
  const plugin = bluetoothPlugin();
  if (!plugin) throw new Error('Install the ThronomedICE Android/iOS application to connect Bluetooth devices.');
  const discovered = profile ? (typeof profile === 'string' ? { profile } : profile) : await discoverDeviceProfile(deviceId, deviceName);
  if (!['thronomedice-json', 'standard_health_thermometer'].includes(discovered.profile)) {
    throw new Error('Η συσκευή δεν εκθέτει ακόμη υποστηριζόμενο προφίλ μέτρησης. Δεν θα αποθηκευτούν δεδομένα μέχρι να προστεθεί ο πραγματικός αποκωδικοποιητής της.');
  }
  const isThronomedICE = discovered.profile === 'thronomedice-json';
  const service = isThronomedICE ? THRONOMEDICE_SVC : (discovered.temperatureService || HTS);
  const characteristic = isThronomedICE ? THRONOMEDICE_TEMP : (discovered.temperatureCharacteristic || TEMP_MEAS);

  await plugin.startNotifications({ deviceId, service, characteristic }, async (result: any) => {
    try {
      if (!result?.value) return;
      let reading: any;
      if (isThronomedICE) {
        const bytes = base64Bytes(result.value);
        const json = JSON.parse(new TextDecoder().decode(bytes));
        reading = {
          temperature: Number(json.temperature), spo2: Number(json.spo2 || 0), bpm: Number(json.bpm || 0),
          systolic: Number(json.systolic || 0), diastolic: Number(json.diastolic || 0), bp_valid: !!json.bp_valid,
        };
      } else {
        const bytes = base64Bytes(result.value);
        const parsed = parseIeee11073(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength));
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
    await plugin.stopNotifications({ deviceId, service, characteristic }).catch(() => {});
  };
}

export async function provisionDevice(config: any) {
  return registerDevice(config);
}

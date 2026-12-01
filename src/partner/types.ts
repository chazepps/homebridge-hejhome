// Wire types from the public Hejhome Open API v3.0.0 (OpenAPI 3.0.3).
// https://developers.goqual.com/
// Response enums and additional fields may grow without a version change.

export type LinkedAccountStatus = string;

export interface LinkedAccount {
  id: string;
  username?: string;
  status: LinkedAccountStatus;
  linkedAt: string;
}

export interface Page {
  nextPageToken?: string;
}

export interface LinkedAccountsResponse {
  items: LinkedAccount[];
  page: Page;
}

export interface ProblemError {
  pointer?: string;
  parameter?: string;
  code: string;
  detail?: string;
}

export interface ProblemDetail {
  type?: string;
  title?: string;
  status?: number;
  detail?: string;
  instance?: string;
  code?: string;
  errors?: ProblemError[];
}

export type SpaceType = string;

export interface Space {
  id: string;
  type: SpaceType;
  parentId?: string;
  name: string;
  linkedAccountId: string;
}

export interface SpacesResponse {
  items: Space[];
  page: Page;
}

export type Connection = string;

export interface Device {
  id: string;
  name: string;
  connection?: Connection;
  modelName?: string;
  model?: string;
  linkedAccountId: string;
}

export interface DevicesResponse {
  items: Device[];
  page: Page;
}

export const CAPABILITY_TYPES = [
  'onOff',
  'brightness',
  'colorSetting',
  'mode',
  'toggle',
  'lock',
  'targetTemperature',
  'fanSpeed',
  'siren',
  'colorTemperature',
  'startUpOnOff',
  'presenceHoldTime',
  'sensitivity',
  'autoOffTimer',
  'temperatureSensor',
  'humiditySensor',
  'battery',
  'onlineStatus',
  'contactSensor',
  'motionSensor',
  'presenceSensor',
  'leakSensor',
  'smokeSensor',
  'airQualitySensor',
  'energyMeter',
  'thermostatRunningState',
  'filterState',
  'illuminanceSensor',
  'deviceTemperature',
  'passcodeManagement',
  'accessLog',
  'alarmLog',
  'irKey',
  'soundVolume',
  'onOffTransition',
  'startUpLight',
  'pressMotion',
  'thresholdAlarmLimit',
  'actuationCount',
  'carbonMonoxideSensor',
] as const;
export type KnownCapabilityType = typeof CAPABILITY_TYPES[number];
export type CapabilityType = string;

export type CapabilityAccess = string;

export type CapabilityUnit = string;

export interface ValueRange {
  min?: number;
  max?: number;
  step?: number;
  unit?: CapabilityUnit;
}

export interface CapabilityDescriptor {
  type: CapabilityType;
  instance?: string;
  access: CapabilityAccess;
  writableFields?: string[];
  commands?: string[];
  range?: ValueRange;
  fieldRanges?: Record<string, ValueRange>;
  values?: string[];
}

export interface CapabilitiesResponse {
  deviceId: string;
  capabilities: CapabilityDescriptor[];
}

export interface CapabilityState {
  instance?: string;
  reportedAt?: string;
  fieldReportedAt?: Record<string, string>;
  receivedAt?: string;
  fieldReceivedAt?: Record<string, string>;
  readStatus?: string;
  onOff?: {
    on?: boolean;
  };
  brightness?: {
    percent?: number;
  };
  colorSetting?: {
    hsv?: {
      hue?: number;
      saturation?: number;
      value?: number;
    };
  };
  mode?: {
    current?: string;
  };
  toggle?: {
    on?: boolean;
  };
  lock?: {
    state?: string;
  };
  targetTemperature?: {
    celsius?: number;
  };
  fanSpeed?: {
    level?: string;
    numeric?: number;
  };
  siren?: {
    on?: boolean;
    volume?: string;
    visual?: boolean;
    maxDurationSeconds?: number;
  };
  colorTemperature?: {
    kelvin?: number;
  };
  startUpOnOff?: {
    state?: string;
  };
  presenceHoldTime?: {
    holdSeconds?: number;
  };
  sensitivity?: {
    level?: number;
  };
  autoOffTimer?: {
    timeoutSeconds?: number;
  };
  temperatureSensor?: {
    celsius?: number;
  };
  humiditySensor?: {
    percent?: number;
  };
  battery?: {
    percent?: number;
    chargeState?: string;
  };
  onlineStatus?: {
    online?: boolean;
  };
  contactSensor?: {
    open?: boolean;
  };
  motionSensor?: {
    detected?: boolean;
  };
  presenceSensor?: {
    present?: boolean;
  };
  leakSensor?: {
    detected?: boolean;
  };
  smokeSensor?: {
    detected?: boolean;
  };
  airQualitySensor?: {
    coPpm?: number;
  };
  energyMeter?: {
    currentAmperes?: number;
    powerWatts?: number;
    voltageVolts?: number;
  };
  thermostatRunningState?: {
    state?: string;
  };
  filterState?: {
    lifeRemainingPercent?: number;
  };
  illuminanceSensor?: {
    lux?: number;
  };
  deviceTemperature?: {
    celsius?: number;
  };
  soundVolume?: {
    level?: number;
  };
  onOffTransition?: {
    onSeconds?: number;
    offSeconds?: number;
  };
  startUpLight?: {
    behavior?: string;
    light?: {
      mode?: string;
      brightnessPercent?: number;
      kelvin?: number;
      hsv?: {
        hue?: number;
        saturation?: number;
        value?: number;
      };
    };
  };
  pressMotion?: {
    pressPositionPercent?: number;
    releasePositionPercent?: number;
    holdSeconds?: number;
    pressAngleDegrees?: number;
    forceFactor?: number;
  };
  thresholdAlarmLimit?: {
    overTemperatureCelsius?: number;
    underTemperatureCelsius?: number;
    overHumidityPercent?: number;
    underHumidityPercent?: number;
  };
  actuationCount?: {
    count?: number;
  };
  carbonMonoxideSensor?: {
    detected?: boolean;
    testInProgress?: boolean;
  };
}

export interface DeviceStateResponse {
  deviceId: string;
  reported: CapabilityState[];
}

export interface DeviceStatesResponse {
  items: DeviceStateResponse[];
  page: Page;
}

interface DesiredFields {
  instance?: string;
  onOff?: {
    on?: boolean;
  };
  brightness?: {
    percent?: number;
  };
  colorSetting?: {
    hsv?: {
      hue?: number;
      saturation?: number;
      value?: number;
    };
  };
  mode?: {
    current?: string;
  };
  toggle?: {
    on?: boolean;
  };
  targetTemperature?: {
    celsius?: number;
  };
  fanSpeed?: {
    level?: 'AUTO' | 'LOW' | 'MEDIUM' | 'HIGH';
    numeric?: number;
  };
  siren?: {
    on?: boolean;
    volume?: 'MUTE' | 'LOW' | 'MEDIUM' | 'HIGH';
    visual?: boolean;
    maxDurationSeconds?: number;
  };
  colorTemperature?: {
    kelvin?: number;
  };
  startUpOnOff?: {
    state?: 'ON' | 'OFF' | 'PREVIOUS';
  };
  presenceHoldTime?: {
    holdSeconds?: number;
  };
  sensitivity?: {
    level?: number;
  };
  autoOffTimer?: {
    timeoutSeconds?: number;
  };
  soundVolume?: {
    level?: number;
  };
  startUpLight?: {
    behavior?: 'DEFAULT' | 'PREVIOUS' | 'CUSTOM';
    light?: {
      mode?: 'HSV' | 'COLOR_TEMPERATURE';
      brightnessPercent?: number;
      kelvin?: number;
      hsv?: {
        hue?: number;
        saturation?: number;
        value?: number;
      };
    };
  };
  pressMotion?: {
    pressPositionPercent?: number;
    releasePositionPercent?: number;
    holdSeconds?: number;
    pressAngleDegrees?: number;
    forceFactor?: number;
  };
  thresholdAlarmLimit?: {
    overTemperatureCelsius?: number;
    underTemperatureCelsius?: number;
    overHumidityPercent?: number;
    underHumidityPercent?: number;
  };
}

// A desired entry contains one capability and its optional instance.
type DesiredKey = Exclude<keyof DesiredFields, 'instance'>;
export type CapabilityCommand = {
  [K in DesiredKey]: Pick<DesiredFields, 'instance'> & Required<Pick<DesiredFields, K>>
    & Partial<Record<Exclude<DesiredKey, K>, never>>;
}[DesiredKey];

export interface ControlRequest {
  desired: CapabilityCommand[];
}

export interface DeviceCommandRequest {
  capability: CapabilityType;
  instance?: string;
  command: string;
  arguments?: {
    key?: string;
  };
}

export type UnlockMethod = string;

export interface AccessLog {
  method?: UnlockMethod;
  occurredAt: string;
  receivedAt?: string;
}

export interface AccessLogsResponse {
  items: AccessLog[];
  page: Page;
}

export type AlarmType = string;

export interface AlarmLog {
  types?: AlarmType[];
  occurredAt: string;
  receivedAt?: string;
}

export interface AlarmLogsResponse {
  items: AlarmLog[];
  page: Page;
}

export type PasscodeStatus = string;

export type PasscodeType = string;

export type DayOfWeek = 'MONDAY' | 'TUESDAY' | 'WEDNESDAY' | 'THURSDAY' | 'FRIDAY' | 'SATURDAY' | 'SUNDAY';

export type TimeOfDay = string;

export interface PasscodeSchedule {
  days?: DayOfWeek[];
  startTime?: TimeOfDay;
  endTime?: TimeOfDay;
}

export interface TemporaryPasscode {
  id: string;
  name?: string;
  status: PasscodeStatus;
  type?: PasscodeType;
  startDateTime?: string;
  endDateTime?: string;
  schedules?: PasscodeSchedule[];
}

export interface PasscodesResponse {
  items: TemporaryPasscode[];
  page: Page;
}

export type PasscodeTypeInput = 'MULTIPLE' | 'ONE_TIME';

export interface CreatePasscodeRequest {
  name: string;
  passcode: string;
  type: PasscodeTypeInput;
  startDateTime?: string;
  endDateTime?: string;
  schedules?: PasscodeSchedule[];
}

export interface UpdatePasscodeRequest {
  name: string;
  passcode: string;
  type: PasscodeTypeInput;
  startDateTime?: string;
  endDateTime?: string;
  schedules?: PasscodeSchedule[];
}

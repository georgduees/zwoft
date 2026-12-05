// Steady-state road-load model: power <-> speed. Ported from pZwift.

const GRAVITY_MPS2 = 9.80665;
const SEA_LEVEL_PRESSURE_PA = 101325;
const SEA_LEVEL_TEMPERATURE_K = 288.15;
const LAPSE_RATE_K_PER_M = 0.0065;
const DRY_AIR_GAS_CONSTANT = 287.05;

export const DEFAULT_CYCLING_PHYSICS = Object.freeze({
  bikeMassKg: 8,
  cdaM2: 0.4,
  rollingResistance: 0.004,
  drivetrainEfficiency: 0.975,
  windMps: 0,
  altitudeM: 0,
  temperatureC: 15,
  rotatingMassKg: 1.5,
});

export function airDensityKgM3(altitudeM = 0, temperatureC = 15): number {
  if (!Number.isFinite(altitudeM) || altitudeM < 0 || altitudeM > 11000 ||
      !Number.isFinite(temperatureC) || temperatureC <= -273.15) {
    throw new RangeError('Altitude and air temperature must be physically valid.');
  }
  const temperatureK = temperatureC + 273.15;
  const pressureRatio = 1 - LAPSE_RATE_K_PER_M * altitudeM / SEA_LEVEL_TEMPERATURE_K;
  if (pressureRatio <= 0) throw new RangeError('Altitude is outside the supported atmosphere model.');
  const pressurePa = SEA_LEVEL_PRESSURE_PA * pressureRatio ** 5.2558797;
  return pressurePa / (DRY_AIR_GAS_CONSTANT * temperatureK);
}

interface RoadLoad {
  speedMps: number; gradePct: number; massKg: number; cdaM2: number;
  airDensity: number; windMps: number; rollingResistance: number;
}

function roadLoadForces({
  speedMps, gradePct, massKg, cdaM2, airDensity, windMps, rollingResistance,
}: RoadLoad) {
  const slopeAngle = Math.atan(gradePct / 100);
  const gradeForceN = massKg * GRAVITY_MPS2 * Math.sin(slopeAngle);
  const rollingForceN = massKg * GRAVITY_MPS2 * rollingResistance * Math.cos(slopeAngle);
  const relativeAirSpeed = speedMps + windMps;
  const aeroForceN = 0.5 * airDensity * cdaM2
    * relativeAirSpeed * Math.abs(relativeAirSpeed);
  return { gradeForceN, rollingForceN, aeroForceN };
}

interface PhysicsInputs {
  speedMps: number; gradePct: number; riderKg: number; bikeMassKg: number; cdaM2: number;
  rollingResistance: number; drivetrainEfficiency: number; windMps: number; airDensity: number;
  rotatingMassKg?: number;
}

function validatePhysics({
  speedMps, gradePct, riderKg, bikeMassKg, cdaM2, rollingResistance,
  drivetrainEfficiency, windMps, airDensity, rotatingMassKg = 0,
}: PhysicsInputs): void {
  const values = [speedMps, gradePct, riderKg, bikeMassKg, cdaM2, rollingResistance,
    drivetrainEfficiency, windMps, airDensity, rotatingMassKg];
  if (!values.every(Number.isFinite) || speedMps < 0 || riderKg < 0 || bikeMassKg < 0 ||
      cdaM2 < 0 || rollingResistance < 0 || drivetrainEfficiency <= 0 ||
      drivetrainEfficiency > 1 || airDensity <= 0 || rotatingMassKg < 0) {
    throw new RangeError('Cycling physics inputs must be finite and within physical bounds.');
  }
}

export interface RiderParams {
  gradePct: number;
  riderKg: number;
  bikeMassKg?: number;
  cdaM2?: number;
  rollingResistance?: number;
  drivetrainEfficiency?: number;
  windMps?: number;
  airDensity?: number;
}

export function estimateRequiredPowerW({
  speedKmh, gradePct, riderKg,
  bikeMassKg = DEFAULT_CYCLING_PHYSICS.bikeMassKg,
  cdaM2 = DEFAULT_CYCLING_PHYSICS.cdaM2,
  rollingResistance = DEFAULT_CYCLING_PHYSICS.rollingResistance,
  drivetrainEfficiency = DEFAULT_CYCLING_PHYSICS.drivetrainEfficiency,
  windMps = DEFAULT_CYCLING_PHYSICS.windMps,
  airDensity = airDensityKgM3(
    DEFAULT_CYCLING_PHYSICS.altitudeM,
    DEFAULT_CYCLING_PHYSICS.temperatureC,
  ),
}: RiderParams & { speedKmh: number }): number {
  if (!Number.isFinite(speedKmh) || speedKmh < 0) {
    throw new RangeError('Speed must be finite and non-negative.');
  }
  const speedMps = speedKmh / 3.6;
  validatePhysics({
    speedMps, gradePct, riderKg, bikeMassKg, cdaM2, rollingResistance,
    drivetrainEfficiency, windMps, airDensity,
  });
  const forces = roadLoadForces({
    speedMps, gradePct, massKg: riderKg + bikeMassKg, cdaM2, airDensity,
    windMps, rollingResistance,
  });
  return Math.max(0, speedMps
    * (forces.gradeForceN + forces.rollingForceN + forces.aeroForceN)
    / drivetrainEfficiency);
}

export function integrateSpeedMps({
  speedMps, powerW, gradePct, riderKg,
  bikeMassKg = DEFAULT_CYCLING_PHYSICS.bikeMassKg,
  rotatingMassKg = DEFAULT_CYCLING_PHYSICS.rotatingMassKg,
  cdaM2 = DEFAULT_CYCLING_PHYSICS.cdaM2,
  rollingResistance = DEFAULT_CYCLING_PHYSICS.rollingResistance,
  drivetrainEfficiency = DEFAULT_CYCLING_PHYSICS.drivetrainEfficiency,
  windMps = DEFAULT_CYCLING_PHYSICS.windMps,
  airDensity = airDensityKgM3(
    DEFAULT_CYCLING_PHYSICS.altitudeM,
    DEFAULT_CYCLING_PHYSICS.temperatureC,
  ),
  dtS,
}: RiderParams & { speedMps: number; powerW: number; dtS: number; rotatingMassKg?: number }): number {
  if (!Number.isFinite(powerW) || powerW < 0 || !Number.isFinite(dtS) || dtS <= 0) {
    throw new RangeError('Power and elapsed time must be finite and non-negative.');
  }
  validatePhysics({
    speedMps, gradePct, riderKg, bikeMassKg, cdaM2, rollingResistance,
    drivetrainEfficiency, windMps, airDensity, rotatingMassKg,
  });
  const massKg = riderKg + bikeMassKg;
  const forces = roadLoadForces({
    speedMps, gradePct, massKg, cdaM2, airDensity, windMps, rollingResistance,
  });
  const driveForceN = powerW * drivetrainEfficiency / Math.max(speedMps, 1.5);
  const acceleration = (driveForceN - forces.gradeForceN
    - forces.rollingForceN - forces.aeroForceN) / (massKg + rotatingMassKg);
  return Math.max(0, speedMps + acceleration * dtS);
}

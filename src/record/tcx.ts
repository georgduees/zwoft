// Training Center XML (TCX) export: accepted by Strava, Garmin Connect,
// TrainingPeaks, intervals.icu. Indoor ride without positions; power and
// speed go into the ActivityExtension v2 trackpoint extension.

import { lapSlices, summarizeSamples, type Ride, type Sample } from './ride';

const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

const trackpoint = (s: Sample) => [
  '          <Trackpoint>',
  `            <Time>${iso(s.t)}</Time>`,
  `            <AltitudeMeters>${s.altitudeM.toFixed(1)}</AltitudeMeters>`,
  `            <DistanceMeters>${s.distanceM.toFixed(1)}</DistanceMeters>`,
  s.heartRate > 0 ? `            <HeartRateBpm><Value>${s.heartRate}</Value></HeartRateBpm>` : '',
  `            <Cadence>${Math.min(s.cadenceRpm, 254)}</Cadence>`,
  '            <Extensions><ns3:TPX>',
  `              <ns3:Speed>${(s.speedKmh / 3.6).toFixed(2)}</ns3:Speed>`,
  `              <ns3:Watts>${s.powerW}</ns3:Watts>`,
  '            </ns3:TPX></Extensions>',
  '          </Trackpoint>',
].filter(Boolean).join('\n');

/** One Lap element per ride lap (a CRIT has several). */
export function toTcx(ride: Ride, creator = 'Zwoft'): string {
  let startM = 0;
  const laps = lapSlices(ride).map((lap, i) => {
    const sum = summarizeSamples(lap, startM);
    startM = lap.at(-1)?.distanceM ?? startM;
    return `      <Lap StartTime="${iso(i === 0 ? ride.startedAt : lap[0]?.t ?? ride.startedAt)}">
        <TotalTimeSeconds>${sum.durationS}</TotalTimeSeconds>
        <DistanceMeters>${sum.distanceM.toFixed(1)}</DistanceMeters>
        <MaximumSpeed>${(Math.max(0, ...lap.map((s) => s.speedKmh)) / 3.6).toFixed(2)}</MaximumSpeed>
        <Calories>${Math.round(sum.energyKj)}</Calories>
        <Intensity>Active</Intensity>
        <TriggerMethod>Manual</TriggerMethod>
        <Track>
${lap.map(trackpoint).join('\n')}
        </Track>
        <Extensions><ns3:LX><ns3:AvgWatts>${Math.round(sum.avgPowerW)}</ns3:AvgWatts></ns3:LX></Extensions>
      </Lap>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2"
  xmlns:ns3="http://www.garmin.com/xmlschemas/ActivityExtension/v2">
  <Activities>
    <Activity Sport="Biking">
      <Id>${iso(ride.startedAt)}</Id>
${laps.join('\n')}
      <Creator xsi:type="Device_t" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><Name>${creator}</Name></Creator>
    </Activity>
  </Activities>
</TrainingCenterDatabase>
`;
}

export function tcxFileName(ride: Ride): string {
  return `zwoft-${new Date(ride.startedAt).toISOString().slice(0, 16).replace(/[T:]/g, '-')}.tcx`;
}

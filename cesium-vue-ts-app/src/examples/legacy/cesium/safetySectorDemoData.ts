import type { SafetySectorInput, SafetySectorTracePointInput } from '@wmcs/cesium';

export type SafetySectorEquipmentType = '火箭' | '高炮';

export interface SafetySectorEquipmentData {
  sectors: SafetySectorInput[];
  trace: SafetySectorTracePointInput[];
}

export interface SafetySectorDemoPoint {
  id: string;
  code: string;
  name: string;
  longitude: number;
  latitude: number;
  altitude: number;
  equipment: Record<SafetySectorEquipmentType, SafetySectorEquipmentData>;
}

const rocketTrace: SafetySectorTracePointInput[] = [
  { elevationAngle: 15, targetX: 11_200 },
  { elevationAngle: 30, targetX: 15_000 },
  { elevationAngle: 45, targetX: 13_600 },
  { elevationAngle: 60, targetX: 9_200 },
  { elevationAngle: 75, targetX: 4_600 },
];

const cannonTrace: SafetySectorTracePointInput[] = [
  { elevationAngle: 10, targetX: 4_200 },
  { elevationAngle: 25, targetX: 7_200 },
  { elevationAngle: 45, targetX: 6_500 },
  { elevationAngle: 65, targetX: 4_800 },
  { elevationAngle: 80, targetX: 2_300 },
];

export const safetySectorDemoPoints: SafetySectorDemoPoint[] = [
  {
    id: 'luquan',
    code: 'HB-SJZ-017',
    name: '鹿泉固定作业点',
    longitude: 114.3028,
    latitude: 38.0692,
    altitude: 238,
    equipment: {
      火箭: {
        trace: rocketTrace,
        sectors: [
          { id: 'LQ-R-01', areaCode: 'R-01', minElevation: 28, maxElevation: 58, startAzimuth: 315, endAzimuth: 35 },
          { id: 'LQ-R-02', areaCode: 'R-02', minElevation: 20, maxElevation: 48, startAzimuth: 68, endAzimuth: 126 },
          { id: 'LQ-R-03', areaCode: 'R-03', minElevation: 36, maxElevation: 72, startAzimuth: 172, endAzimuth: 238 },
        ],
      },
      高炮: {
        trace: cannonTrace,
        sectors: [
          { id: 'LQ-C-01', areaCode: 'C-01', minElevation: 20, maxElevation: 62, startAzimuth: 330, endAzimuth: 42 },
          { id: 'LQ-C-02', areaCode: 'C-02', minElevation: 32, maxElevation: 75, startAzimuth: 112, endAzimuth: 184 },
        ],
      },
    },
  },
  {
    id: 'chongli',
    code: 'HB-ZJK-006',
    name: '崇礼火箭作业点',
    longitude: 115.2826,
    latitude: 40.9748,
    altitude: 1_342,
    equipment: {
      火箭: {
        trace: rocketTrace,
        sectors: [
          { id: 'CL-R-01', areaCode: 'R-11', minElevation: 24, maxElevation: 52, startAzimuth: 292, endAzimuth: 354 },
          { id: 'CL-R-02', areaCode: 'R-12', minElevation: 34, maxElevation: 68, startAzimuth: 28, endAzimuth: 96 },
          { id: 'CL-R-03', areaCode: 'R-13', minElevation: 18, maxElevation: 44, startAzimuth: 128, endAzimuth: 196 },
          { id: 'CL-R-04', areaCode: 'R-14', minElevation: 42, maxElevation: 76, startAzimuth: 218, endAzimuth: 272 },
        ],
      },
      高炮: {
        trace: cannonTrace,
        sectors: [
          { id: 'CL-C-01', areaCode: 'C-11', minElevation: 25, maxElevation: 65, startAzimuth: 300, endAzimuth: 18 },
          { id: 'CL-C-02', areaCode: 'C-12', minElevation: 38, maxElevation: 78, startAzimuth: 76, endAzimuth: 152 },
        ],
      },
    },
  },
];

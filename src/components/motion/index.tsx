import type { ReactNode } from 'react';
import { SparkSaltingMotion } from './SparkSaltingMotion';

export interface MotionPlacement {
  node: ReactNode;
  afterHeading?: string;
}

export function getMotionExplainer(lessonId: string): MotionPlacement | null {
  switch (lessonId) {
    case 'spark-data-skew-bucketing-and-dpp':
      return {
        node: <SparkSaltingMotion />,
        afterHeading: 'Key Salting',
      };
    default:
      return null;
  }
}

import type { ReactNode } from 'react';
import { SparkSaltingMotion } from './SparkSaltingMotion';

export function getMotionExplainer(lessonId: string): ReactNode | null {
  switch (lessonId) {
    case 'spark-data-skew-bucketing-and-dpp':
      return <SparkSaltingMotion />;
    default:
      return null;
  }
}

/* eslint-disable react-refresh/only-export-components */
import type { ReactNode } from 'react';
import { HybridRagMotion } from './HybridRagMotion';
import { IcebergPruningMotion } from './IcebergPruningMotion';
import { KafkaRebalanceMotion } from './KafkaRebalanceMotion';
import { ScdType2Motion } from './ScdType2Motion';
import { SparkAqeMotion } from './SparkAqeMotion';
import { SparkJoinMotion } from './SparkJoinMotion';
import { SparkSaltingMotion } from './SparkSaltingMotion';
import { SparkShuffleMotion } from './SparkShuffleMotion';
import { SqlExecutionOrderMotion } from './SqlExecutionOrderMotion';

export interface MotionPlacement {
  node: ReactNode;
  afterHeading?: string;
}

export const MOTION_EXPLAINER_IDS = [
  'spark-data-skew-bucketing-and-dpp',
  'spark-jobs-stages-tasks-shuffle',
  'spark-broadcast-shuffle-sort-merge-joins',
  'spark-adaptive-query-execution',
  'sql-26-logical-execution-order',
  'dm-scd-types-0-1-2-3',
  'kafka-consumer-groups-assignment-parallelism',
  'ice-04-manifest-lists-and-manifests',
  'genai-hybrid-search-bm25-rrf-reranking',
] as const;

export function getMotionExplainer(lessonId: string): MotionPlacement | null {
  switch (lessonId) {
    case 'spark-data-skew-bucketing-and-dpp':
      return {
        node: <SparkSaltingMotion />,
        afterHeading: 'Key Salting',
      };
    case 'spark-jobs-stages-tasks-shuffle':
      return {
        node: <SparkShuffleMotion />,
        afterHeading: 'Anatomy of a Shuffle',
      };
    case 'spark-broadcast-shuffle-sort-merge-joins':
      return {
        node: <SparkJoinMotion />,
        afterHeading: 'The Three Physical Equi-Join Strategies',
      };
    case 'spark-adaptive-query-execution':
      return {
        node: <SparkAqeMotion />,
        afterHeading: 'The AQE Stage-Boundary Re-Optimization Loop',
      };
    case 'sql-26-logical-execution-order':
      return {
        node: <SqlExecutionOrderMotion />,
        afterHeading: 'The 8-Step Logical Evaluation Pipeline',
      };
    case 'dm-scd-types-0-1-2-3':
      return {
        node: <ScdType2Motion />,
        afterHeading: 'Why SCD Type 2 Requires Half-Open Intervals',
      };
    case 'kafka-consumer-groups-assignment-parallelism':
      return {
        node: <KafkaRebalanceMotion />,
        afterHeading: 'Parallelism Ceiling',
      };
    case 'ice-04-manifest-lists-and-manifests':
      return {
        node: <IcebergPruningMotion />,
        afterHeading: 'Layer 1: Manifest List',
      };
    case 'genai-hybrid-search-bm25-rrf-reranking':
      return {
        node: <HybridRagMotion />,
        afterHeading: 'Reciprocal Rank Fusion',
      };
    default:
      return null;
  }
}

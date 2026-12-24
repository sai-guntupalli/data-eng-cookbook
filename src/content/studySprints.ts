export interface StudySprintItem {
  kind: 'lesson' | 'challenge';
  courseSlug: string;
  itemId: string;
  title: string;
  tag: string;
}

export interface StudySprint {
  id: string;
  title: string;
  durationLabel: string;
  description: string;
  items: StudySprintItem[];
}

export const STUDY_SPRINTS: StudySprint[] = [
  {
    id: 'de-7-day-cram',
    title: '7-Day DE Interview Cram',
    durationLabel: '8 core stops',
    description:
      'High-yield fundamentals across SQL execution order, Python DSA, Spark shuffle & salting, SCD Type 2, and architecture.',
    items: [
      {
        kind: 'lesson',
        courseSlug: 'sql',
        itemId: 'sql-26-logical-execution-order',
        title: 'SQL Logical Execution Order',
        tag: 'SQL',
      },
      {
        kind: 'challenge',
        courseSlug: 'sql',
        itemId: 'sql-ch-01',
        title: 'Department Top-2 Distinct Salaries',
        tag: 'SQL Lab',
      },
      {
        kind: 'challenge',
        courseSlug: 'python',
        itemId: 'py-lc-two-sum',
        title: 'Two Sum / Pair Reconciliation',
        tag: 'Python Lab',
      },
      {
        kind: 'lesson',
        courseSlug: 'pyspark',
        itemId: 'spark-jobs-stages-tasks-shuffle',
        title: 'Spark Jobs, Stages & Shuffle',
        tag: 'PySpark',
      },
      {
        kind: 'lesson',
        courseSlug: 'pyspark',
        itemId: 'spark-data-skew-bucketing-and-dpp',
        title: 'Data Skew & Key Salting (Motion)',
        tag: 'PySpark',
      },
      {
        kind: 'challenge',
        courseSlug: 'pyspark',
        itemId: 'spark-top-n-per-group',
        title: 'Top-N Salaries per Department',
        tag: 'PySpark Lab',
      },
      {
        kind: 'lesson',
        courseSlug: 'data-modeling',
        itemId: 'dm-scd-types-0-1-2-3',
        title: 'SCD Types 0, 1, 2 & 3',
        tag: 'Modeling',
      },
      {
        kind: 'lesson',
        courseSlug: 'system-design',
        itemId: 'sd-07-kappa-lambda-medallion',
        title: 'Medallion, Lambda & Kappa',
        tag: 'Design',
      },
    ],
  },
  {
    id: 'sql-pyspark-core',
    title: 'SQL & PySpark Coding Core',
    durationLabel: '8 coding labs',
    description:
      'Practice the exact window functions, rolling aggregates, gaps & islands, and sessionization problems asked in technical screens.',
    items: [
      {
        kind: 'challenge',
        courseSlug: 'sql',
        itemId: 'sql-ch-03',
        title: 'SQL Window Ranking Starter',
        tag: 'Easy',
      },
      {
        kind: 'challenge',
        courseSlug: 'sql',
        itemId: 'sql-ch-01',
        title: 'Department Top-2 Distinct Salaries',
        tag: 'Medium',
      },
      {
        kind: 'challenge',
        courseSlug: 'sql',
        itemId: 'sql-ch-04',
        title: 'Advanced Window Analytics',
        tag: 'Hard',
      },
      {
        kind: 'challenge',
        courseSlug: 'pyspark',
        itemId: 'spark-cumulative-revenue',
        title: 'Row-Exact Cumulative Revenue',
        tag: 'Easy',
      },
      {
        kind: 'challenge',
        courseSlug: 'pyspark',
        itemId: 'spark-top-n-per-group',
        title: 'Top-N Salaries per Department',
        tag: 'Medium',
      },
      {
        kind: 'challenge',
        courseSlug: 'pyspark',
        itemId: 'spark-rolling-7d-avg',
        title: '7-Day Rolling Sensor Average',
        tag: 'Medium',
      },
      {
        kind: 'challenge',
        courseSlug: 'pyspark',
        itemId: 'spark-consecutive-streaks',
        title: 'Longest Consecutive Active Streak',
        tag: 'Hard',
      },
      {
        kind: 'challenge',
        courseSlug: 'pyspark',
        itemId: 'spark-sessionization-30min',
        title: '30-Minute Clickstream Sessionization',
        tag: 'Hard',
      },
    ],
  },
  {
    id: 'lakehouse-streaming-ai',
    title: 'Lakehouse, Streaming & AI Systems',
    durationLabel: '8 modern topics',
    description:
      'Master ACID lakehouse internals, Snowflake pruning, Kafka consumer groups, Airflow runtime, RAG retrieval, and bounded AI agents.',
    items: [
      {
        kind: 'lesson',
        courseSlug: 'delta-lake',
        itemId: 'dl-transaction-log-and-checkpoints',
        title: 'Delta Lake _delta_log ACID Replay',
        tag: 'Delta Lake',
      },
      {
        kind: 'lesson',
        courseSlug: 'apache-iceberg',
        itemId: 'ice-04-manifest-lists-and-manifests',
        title: 'Iceberg Two-Level Pruning',
        tag: 'Iceberg',
      },
      {
        kind: 'lesson',
        courseSlug: 'snowflake',
        itemId: 'sf-01-architecture-three-layers',
        title: 'Snowflake Three-Layer Architecture',
        tag: 'Snowflake',
      },
      {
        kind: 'lesson',
        courseSlug: 'kafka',
        itemId: 'kafka-consumer-groups-assignment-parallelism',
        title: 'Kafka Consumer Groups',
        tag: 'Kafka',
      },
      {
        kind: 'lesson',
        courseSlug: 'airflow',
        itemId: 'af-scheduler-webserver-triggerer-workers-db',
        title: 'Airflow Runtime Architecture',
        tag: 'Airflow',
      },
      {
        kind: 'lesson',
        courseSlug: 'genai-llm',
        itemId: 'genai-hybrid-search-bm25-rrf-reranking',
        title: 'Hybrid RAG Retrieval & Reranking',
        tag: 'GenAI',
      },
      {
        kind: 'lesson',
        courseSlug: 'ai-agents',
        itemId: 'agent-core-agent-loop-termination',
        title: 'Bounded AI Agent Loop (ReAct)',
        tag: 'AI Agents',
      },
      {
        kind: 'challenge',
        courseSlug: 'system-design',
        itemId: 'sd-ch-1',
        title: 'Sizing & Economics Lab',
        tag: 'Design Lab',
      },
    ],
  },
];

import {
  Bot,
  Boxes,
  BrainCircuit,
  Cloud,
  Code2,
  Container,
  Cpu,
  Database,
  Flame,
  GitBranch,
  HardDrive,
  Layers,
  Network,
  Snowflake,
  Sparkles,
  Table2,
  Terminal,
  Workflow,
  Zap,
} from 'lucide-react';

interface CourseIconProps {
  slug: string;
  accentColor: string;
  size?: 'sm' | 'md';
}

export function CourseIcon({ slug, accentColor, size = 'md' }: CourseIconProps) {
  const iconSize = size === 'sm' ? 16 : 20;
  const boxClass = size === 'sm' ? 'w-8 h-8 rounded-lg' : 'w-11 h-11 rounded-xl';

  const renderGlyph = () => {
    switch (slug) {
      case 'sql':
        return <Database size={iconSize} />;
      case 'python':
        return <Code2 size={iconSize} />;
      case 'data-modeling':
        return <Network size={iconSize} />;
      case 'pyspark':
        return <Zap size={iconSize} />;
      case 'kafka':
        return <Cpu size={iconSize} />;
      case 'delta-lake':
        return <HardDrive size={iconSize} />;
      case 'apache-iceberg':
        return <Table2 size={iconSize} />;
      case 'snowflake':
        return <Snowflake size={iconSize} />;
      case 'databricks':
        return <Flame size={iconSize} />;
      case 'dbt':
        return <Layers size={iconSize} />;
      case 'airflow':
        return <Workflow size={iconSize} />;
      case 'linux':
        return <Terminal size={iconSize} />;
      case 'git':
        return <GitBranch size={iconSize} />;
      case 'aws':
        return <Cloud size={iconSize} />;
      case 'terraform':
        return <Boxes size={iconSize} />;
      case 'docker-cicd':
        return <Container size={iconSize} />;
      case 'machine-learning':
        return <BrainCircuit size={iconSize} />;
      case 'genai-llm':
        return <Sparkles size={iconSize} />;
      case 'ai-agents':
        return <Bot size={iconSize} />;
      case 'system-design':
        return <Network size={iconSize} />;
      default:
        return <Database size={iconSize} />;
    }
  };

  return (
    <div
      className={`${boxClass} flex items-center justify-center shrink-0`}
      style={{
        backgroundColor: `color-mix(in srgb, ${accentColor} 14%, var(--bg-subtle))`,
        color: accentColor,
      }}
    >
      {renderGlyph()}
    </div>
  );
}

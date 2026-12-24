export interface AiContextPayload {
  courseSlug: string;
  lessonId?: string;
  challengeId?: string;
  prompt?: string;
  userCode?: string;
  lastError?: string;
}

export interface AiResponse {
  text: string;
  references?: string[];
}

export interface AiTutorAdapter {
  isAvailable(): boolean;
  explainConcept(ctx: AiContextPayload): Promise<AiResponse>;
  reviewCode(ctx: AiContextPayload): Promise<AiResponse>;
  generateHint(ctx: AiContextPayload): Promise<AiResponse>;
}

class NullAiAdapter implements AiTutorAdapter {
  isAvailable(): boolean {
    return false;
  }

  async explainConcept(_ctx: AiContextPayload): Promise<AiResponse> {
    void _ctx;
    throw new Error('AI tutor is not configured in static mode.');
  }

  async reviewCode(_ctx: AiContextPayload): Promise<AiResponse> {
    void _ctx;
    throw new Error('AI tutor is not configured in static mode.');
  }

  async generateHint(_ctx: AiContextPayload): Promise<AiResponse> {
    void _ctx;
    throw new Error('AI tutor is not configured in static mode.');
  }
}

let cachedAiAdapter: AiTutorAdapter | null = null;

export function getAiTutorAdapter(): AiTutorAdapter {
  if (cachedAiAdapter) return cachedAiAdapter;
  const apiUrl = import.meta.env.VITE_AI_API_URL as string | undefined;
  if (apiUrl && apiUrl.trim().length > 0) {
    // Placeholder hook: swap in RemoteAiTutorAdapter when VITE_AI_API_URL is configured.
    cachedAiAdapter = new NullAiAdapter();
  } else {
    cachedAiAdapter = new NullAiAdapter();
  }
  return cachedAiAdapter;
}

export interface PhraseDefinition {
  output: string;
  steps: string[];
}

export function composeGesturePhrase(
  rawTokens: string[],
  phrases: PhraseDefinition[],
  fallback: (tokens: string[]) => string,
): string;

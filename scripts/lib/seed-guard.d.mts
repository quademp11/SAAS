export function isLoopbackHost(hostname: string): boolean;
export function seedRefusal(input: {
  nodeEnv?: string;
  databaseUrl?: string;
  allowRemote?: boolean;
}): string | null;

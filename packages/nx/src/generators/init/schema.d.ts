export interface InitGeneratorSchema {
  harnesses?: string;
  frameworks?: string;
  design?: boolean;
  packageManager?: 'npm' | 'pnpm' | 'yarn' | 'bun';
  force?: boolean;
}

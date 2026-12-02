// Job logs go to stdout, which Blaxel collects; the repo's lint keeps console
// for warnings and errors only.
export function log(message: string): void {
  process.stdout.write(`${message}\n`);
}

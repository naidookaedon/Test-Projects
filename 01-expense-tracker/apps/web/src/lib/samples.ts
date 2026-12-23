/** Fetch one of the bundled sample files as a File, so visitors can try imports without their own data. */
export async function loadSample(name: string, type: string): Promise<File> {
  const res = await fetch(`/samples/${name}`);
  if (!res.ok) throw new Error(`Couldn't load the sample file (${res.status})`);
  return new File([await res.blob()], name, { type });
}

// Road intelligence (H4, D31): the catalog of segments and corridors, the
// route of a load and its use in the recommendations. Imported by the Edge
// Function `recommendations` too, so it stays free of Node and browser APIs.
// The assigned route of a trip (./assigned, D31-E1) is exported from the
// package index instead: the Edge Function resolves every module it reaches
// through its import map (supabase/functions/recommendations/deno.json) and
// does not need it.
export * from './catalog';
export * from './suggest';
export * from './suggester';

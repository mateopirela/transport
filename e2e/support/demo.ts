// Demo data of supabase/seed.sql (B10) that the suite relies on. See
// docs/demo-local.md. Local only: the shared password is published there.

export const DEMO_PASSWORD = 'Demo1234';

export const users = {
  admin: 'admin@demo.test',
  /** An admin without a second factor yet (R5): enrolls one on the first sign-in. */
  adminNew: 'admin.nuevo@demo.test',
  /** Logística (W2): quotes and negotiates what the clients send; with a second factor. */
  logistica: 'logistica@demo.test',
  /** Shipper of Aceros del Norte: its MTY -> GDL trip is unloading in Guadalajara. */
  ana: 'ana.garza@demo.test',
  /** Shipper of Alimentos de Occidente: owns the GDL -> MTY return load. */
  luis: 'luis.ramirez@demo.test',
  /** Shipper of Empaques Plásticos Regios: owns the León -> Apodaca load. */
  sofia: 'sofia.trevino@demo.test',
  /** Gerente of Transportes Regios del Norte: operates both business units. */
  jorge: 'jorge.villarreal@demo.test',
  /** Coordinadora of TRN's "Corredor MTY–GDL": TRN-01, CS53-01 and Pedro. */
  andrea: 'andrea.cavazos@demo.test',
  /** Coordinador of TRN's "Regional Monterrey": RF53-01, TT-01, Raúl and Arturo. */
  hector: 'hector.ibarra@demo.test',
  /** Operator of Transportes Regios: drives the trip in unloading. */
  pedro: 'pedro.lopez@demo.test',
  /** Operator of Transportes Regios without an active trip. */
  raul: 'raul.mendez@demo.test',
  /** Gerente of Fletes Tapatíos ("Principal"): runs RB-01. */
  carmen: 'carmen.navarro@demo.test',
  /** Operator of Fletes Tapatíos: has the Apodaca → GDL trip assigned with RB-01. */
  miguel: 'miguel.hernandez@demo.test',
  /** Hombre-camión (D13): Gerente and operator of José Sánchez Medina, drives JSM-01. */
  jose: 'jose.sanchez@demo.test',
} as const;

export type DemoUser = keyof typeof users;

export const carrierName = 'Transportes Regios del Norte';

export const ids = {
  /** Trip MTY -> GDL in `unloading`, estimated end in 2 hours (load 01). */
  unloadingTrip: '5eed0008-0000-4000-8000-000000000001',
  /** Closed trip MTY -> GDL of Ana with Transportes Regios: Andrea coordinated, Pedro drove (N7). */
  ratedTrip: '5eed0008-0000-4000-8000-000000000003',
  /** Transportes Regios del Norte. */
  regiosCompany: '5eed0002-0000-4000-8000-000000000004',
  /** Load GDL -> MTY, published: the return trip of CS53-01 (B08). */
  returnLoad: '5eed0005-0000-4000-8000-000000000002',
  /** Load Tlaquepaque -> San Nicolás, published, refrigerated: only read (share-links.spec.ts). */
  reeferLoad: '5eed0005-0000-4000-8000-000000000003',
  /** Load León -> Apodaca, published, dry van: nobody has offered on it. */
  leonLoad: '5eed0005-0000-4000-8000-000000000004',
  /** Load MTY -> Tlaquepaque, published, flatbed: nobody has offered on it. */
  flatbedLoad: '5eed0005-0000-4000-8000-000000000005',
  /** Dry van CS53-01 of Transportes Regios, unloading in Guadalajara. */
  dryVan: '5eed0004-0000-4000-8000-000000000002',
  /** Refrigerated trailer RF53-01 of Transportes Regios (free, in Monterrey). */
  reefer: '5eed0004-0000-4000-8000-000000000003',
  /** Torton TT-01 of Transportes Regios (free, in Monterrey). */
  torton: '5eed0004-0000-4000-8000-000000000004',
  /** Operators of Transportes Regios with an account. */
  pedroOperator: '5eed0003-0000-4000-8000-000000000001',
  raulOperator: '5eed0003-0000-4000-8000-000000000002',
  /** "Regional Monterrey", the second business unit of Transportes Regios (G1a). */
  regionalUnit: '5eed0009-0000-4000-8000-000000000002',
  /** Trip Apodaca → GDL of Fletes Tapatíos, assigned (RB-01, Miguel Hernández); shipper Sofía. */
  assignedTrip: '5eed0008-0000-4000-8000-000000000002',
  /** Rabón RB-01 of Fletes Tapatíos. */
  rabon: '5eed0004-0000-4000-8000-000000000007',
  /** Alimentos de Occidente (Luis): no annual cargo insurance policy (I1). */
  luisCompany: '5eed0002-0000-4000-8000-000000000002',
  /** Torton JSM-01 of the hombre-camión José Sánchez, and José as its operator (D13). */
  jsmUnit: '5eed0004-0000-4000-8000-000000000008',
  joseOperator: '5eed0003-0000-4000-8000-000000000006',
  /** Trip Escobedo → Saltillo of Ana with Transportes Regios, $10,000 delivered at 3 % (I3, load 25). */
  ledgerTrip: '5eed0008-0000-4000-8000-000000000021',
  /** Trip MTY -> GDL of Ana with Transportes Regios, $40,000, already paid on both sides (I3, load 17). */
  paidTrip: '5eed0008-0000-4000-8000-000000000006',
  /** Trip MTY -> GDL of Ana with Transportes Regios, $40,000 delivered five weeks ago, overdue and held (I4's quick pay). */
  heldTrip: '5eed0008-0000-4000-8000-000000000008',
  /** Load Apodaca → Zapopan (torton) Ana sent to the platform: $12,000 to her, $10,800 to the carriers (I6, load 26). */
  brokeredLoad: '5eed0005-0000-4000-8000-000000000026',
} as const;

/** Points used for the operator's events (D11: every event has a location). */
export const places = {
  monterrey: { lat: 25.7016, lng: -100.3392 },
  apodaca: { lat: 25.7817, lng: -100.1886 },
  guadalajaraDelivery: { lat: 20.628, lng: -103.356 },
} as const;

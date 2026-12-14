// Option-wise rights. A user's list is stored per property in user_properties.permissions.
export const PERMISSIONS = {
  'availability.view': 'See availability grid and tape chart',
  'availability.edit': 'Change rates and restrictions (stop-sell, CTA, CTD, min stay)',
  'rooms.outoforder': 'Put rooms out of order / back in order',
  'reservations.view': 'See reservations',
  'reservations.create': 'Create reservations',
  'reservations.modify': 'Modify reservations and move rooms',
  'reservations.cancel': 'Cancel reservations',
  'reservations.override': 'Book over restrictions or overbook (manager)',
  'setup.view': 'See property setup',
  'setup.edit': 'Change property, room types, rooms, rate plans and prices',
} as const;

export type Permission = keyof typeof PERMISSIONS;
const ALL = Object.keys(PERMISSIONS) as Permission[];

// Presets applied when a user is given a role on a property.
export const ROLE_PRESETS: Record<string, Permission[]> = {
  admin: ALL,
  duty_manager: ALL.filter((p) => p !== 'setup.edit'),
  reservations: [
    'availability.view', 'availability.edit', 'reservations.view', 'reservations.create',
    'reservations.modify', 'reservations.cancel', 'setup.view',
  ],
  front_office: ['availability.view', 'reservations.view', 'reservations.create', 'reservations.modify', 'setup.view'],
};

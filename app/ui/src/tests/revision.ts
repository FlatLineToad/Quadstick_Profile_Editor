import type { Api } from '@/api/api'

/**
 * The revision of the open profile's view now (`ProfileView.revision`): what an edit that names a mode or a row sends
 * when it comes from the view on screen, as the store does. Without an open profile, 0 (the core then refuses with
 * `no_open_profile`).
 */
export const rev = async (api: Pick<Api, 'view'>): Promise<number> => (await api.view())?.revision ?? 0

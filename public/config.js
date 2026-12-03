/*
 * Configuración de Supabase para TODOS los dispositivos.
 * Copia aquí los datos de: Supabase > Project Settings > API
 *   - Project URL        -> supabaseUrl
 *   - anon public key    -> supabaseAnonKey
 * La anon key es pública por diseño: la seguridad la da Row Level Security (supabase/schema.sql).
 * NUNCA pongas aquí la "service_role" key.
 *
 * Si se deja vacío, la app pregunta en el primer uso (y lo guarda en ese dispositivo).
 */
window.CAJA_CONFIG = {
  supabaseUrl: '',
  supabaseAnonKey: '',
};

import { assertOnline, supabase } from '../lib/supabase';
import type { Database } from '../types/database.types';

type PublicTables = Database['public']['Tables'];
type TableName = keyof PublicTables;

export interface ForeignKeyDeleteRule {
  /** Child table name in public schema */
  table: TableName | string;
  /** Column in the child table that references the parent record's id */
  foreignKey: string;
}

export interface RemoveOptions {
  /** Primary key column name (defaults to 'id') */
  idColumn?: string;
  /** Child rows that should be deleted before deleting this record */
  cascadeDeletes?: ForeignKeyDeleteRule[];
  /** Foreign key columns in related records that should be cleared (set to null) before deleting */
  nullifyReferences?: ForeignKeyDeleteRule[];
}

function formatSupabaseError(message: string): string {
  const lower = message.toLowerCase();
  if (
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('network request failed')
  ) {
    window.dispatchEvent(new CustomEvent('sk:no-internet'));
    return 'No Internet';
  }
  return message;
}

export function createTableService<T extends TableName>(table: T) {
  type Row = PublicTables[T]['Row'];
  type Insert = PublicTables[T]['Insert'];
  type Update = PublicTables[T]['Update'];

  return {
    async list(orderBy = 'created_at', ascending = false): Promise<Row[]> {
      await assertOnline();

      const { data, error } = await supabase
        .from(table)
        .select('*')
        .order(orderBy, { ascending });

      if (error) throw new Error(formatSupabaseError(error.message));
      return (data ?? []) as unknown as Row[];
    },

    async create(payload: Insert): Promise<Row> {
      await assertOnline();

      const { data, error } = await supabase
        .from(table)
        .insert(payload as never)
        .select('*')
        .single();

      if (error) throw new Error(formatSupabaseError(error.message));
      return data as unknown as Row;
    },

    async update(id: string, payload: Update): Promise<Row> {
      await assertOnline();

      const { data, error } = await supabase
        .from(table)
        .update(payload as never)
        .eq('id' as never, id as never)
        .select('*')
        .single();

      if (error) throw new Error(formatSupabaseError(error.message));
      return data as unknown as Row;
    },

    async remove(id: string, options: RemoveOptions = {}): Promise<void> {
      await assertOnline();

      const {
        idColumn = 'id',
        cascadeDeletes = [],
        nullifyReferences = [],
      } = options;

      // 1. Unlink nullable foreign-key references in related tables
      for (const ref of nullifyReferences) {
        const { error: unlinkError } = await supabase
          .from(ref.table as never)
          .update({ [ref.foreignKey]: null } as never)
          .eq(ref.foreignKey as never, id as never);

        if (unlinkError) {
          throw new Error(formatSupabaseError(unlinkError.message));
        }
      }

      // 2. Delete dependent child records referencing this paper
      for (const child of cascadeDeletes) {
        const { error: childError } = await supabase
          .from(child.table as never)
          .delete()
          .eq(child.foreignKey as never, id as never);

        if (childError) {
          throw new Error(formatSupabaseError(childError.message));
        }
      }

      // 3. Delete the main paper/record row
      const { error } = await supabase
        .from(table)
        .delete()
        .eq(idColumn as never, id as never);

      if (error) throw new Error(formatSupabaseError(error.message));
    },
  };
}
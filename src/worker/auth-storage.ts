// User storage utility
// Uses in-memory storage that can be persisted to D1 database or KV

interface User {
  id: string;
  email: string;
  passwordHash: string;
  createdAt: string;
}

// In-memory storage (acts as cache)
let usersStorage: User[] = [];
let storageInitialized = false;

// Initialize storage - loads from D1 if available, otherwise uses in-memory
export async function initStorage(env?: any): Promise<void> {
  if (storageInitialized) return;
  
  if (env?.DB) {
    // Use D1 database for persistence
    try {
      // Create table if it doesn't exist
      await env.DB.prepare(`
        CREATE TABLE IF NOT EXISTS email_auth_users (
          id TEXT PRIMARY KEY,
          email TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          created_at TEXT NOT NULL
        )
      `).run();

      // Ensure other application tables exist (run lightweight migrations)
      await env.DB.prepare(`
        CREATE TABLE IF NOT EXISTS sequences (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          description TEXT,
          user_id TEXT NOT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
      `).run();

      await env.DB.prepare(`
        CREATE TABLE IF NOT EXISTS email_blocks (
          id TEXT PRIMARY KEY,
          sequence_id TEXT NOT NULL,
          type TEXT NOT NULL,
          name TEXT NOT NULL,
          subject_line TEXT,
          preview_text TEXT,
          body_copy TEXT,
          cta_text TEXT,
          cta_url TEXT,
          send_delay_hours INTEGER DEFAULT 0,
          position_x INTEGER DEFAULT 0,
          position_y INTEGER DEFAULT 0,
          notes TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
      `).run();

      await env.DB.prepare(`
        CREATE TABLE IF NOT EXISTS sequence_connections (
          id TEXT PRIMARY KEY,
          sequence_id TEXT NOT NULL,
          source_block_id TEXT NOT NULL,
          target_block_id TEXT NOT NULL,
          condition_type TEXT DEFAULT 'default',
          custom_label TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
      `).run();

      await env.DB.prepare(`
        CREATE TABLE IF NOT EXISTS user_templates (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          description TEXT,
          user_id TEXT NOT NULL,
          sequence_data TEXT NOT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
      `).run();

      await env.DB.prepare(`
        CREATE TABLE IF NOT EXISTS sequence_templates (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          description TEXT,
          created_by_user_id TEXT NOT NULL,
          is_public BOOLEAN DEFAULT FALSE,
          sequence_data TEXT NOT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
      `).run();

      await env.DB.prepare(`
        CREATE TABLE IF NOT EXISTS sequence_exports (
          id TEXT PRIMARY KEY,
          sequence_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          export_type TEXT NOT NULL,
          export_format TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
      `).run();

      await env.DB.prepare(`
        CREATE TABLE IF NOT EXISTS user_credits (
          user_id TEXT PRIMARY KEY,
          credits_balance INTEGER DEFAULT 10000,
          total_credits_used INTEGER DEFAULT 0,
          last_updated DATETIME DEFAULT CURRENT_TIMESTAMP,
          plan TEXT DEFAULT 'Basic',
          is_active BOOLEAN DEFAULT 1,
          email TEXT
        )
      `).run();

      await env.DB.prepare(`
        CREATE TABLE IF NOT EXISTS admin_users (
          id TEXT PRIMARY KEY,
          email TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
      `).run();

      await env.DB.prepare(`
        CREATE TABLE IF NOT EXISTS admin_sessions (
          id TEXT PRIMARY KEY,
          admin_email TEXT NOT NULL,
          token TEXT NOT NULL UNIQUE,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          expires_at DATETIME NOT NULL
        )
      `).run();

      await env.DB.prepare(`
        CREATE TABLE IF NOT EXISTS user_sessions (
          token TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          email TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          expires_at DATETIME NOT NULL
        )
      `).run();

      await env.DB.prepare(`CREATE INDEX IF NOT EXISTS idx_sequences_user_id ON sequences(user_id)`).run();
      await env.DB.prepare(`CREATE INDEX IF NOT EXISTS idx_email_blocks_sequence_id ON email_blocks(sequence_id)`).run();
      await env.DB.prepare(`CREATE INDEX IF NOT EXISTS idx_connections_sequence_id ON sequence_connections(sequence_id)`).run();
      await env.DB.prepare(`CREATE INDEX IF NOT EXISTS idx_user_templates_user_id ON user_templates(user_id)`).run();
      await env.DB.prepare(`CREATE INDEX IF NOT EXISTS idx_user_sessions_user_id ON user_sessions(user_id)`).run();
      
      // Load users from database
      const result = await env.DB.prepare("SELECT * FROM email_auth_users").all();
      if (result.results) {
        usersStorage = (result.results as any[]).map((row: any) => ({
          id: row.id,
          email: row.email,
          passwordHash: row.password_hash,
          createdAt: row.created_at,
        }));
      }
    } catch (error) {
      console.error('Error loading users from D1:', error);
      usersStorage = [];
    }
  } else if (env?.USERS_KV) {
    // Use Cloudflare KV as fallback
    try {
      const stored = await env.USERS_KV.get('users', 'json');
      if (stored) {
        usersStorage = stored;
      }
    } catch (error) {
      console.error('Error loading users from KV:', error);
      usersStorage = [];
    }
  }
  
  storageInitialized = true;
}

// Save users to storage
export async function saveUsers(env?: any): Promise<void> {
  if (env?.DB) {
    // Save to D1 database
    try {
      // Clear existing users and insert all
      await env.DB.prepare("DELETE FROM email_auth_users").run();
      
      // Insert all users
      for (const user of usersStorage) {
        await env.DB.prepare(`
          INSERT INTO email_auth_users (id, email, password_hash, created_at)
          VALUES (?, ?, ?, ?)
        `).bind(user.id, user.email, user.passwordHash, user.createdAt).run();
      }
    } catch (error) {
      console.error('Error saving users to D1:', error);
    }
  } else if (env?.USERS_KV) {
    // Save to Cloudflare KV
    await env.USERS_KV.put('users', JSON.stringify(usersStorage));
  }
  // If neither D1 nor KV is available, data stays in memory only
}

// Get all users
export function getUsers(): User[] {
  return usersStorage;
}

// Get user by email
export function getUserByEmail(email: string): User | undefined {
  return usersStorage.find(u => u.email.toLowerCase() === email.toLowerCase());
}

// Get user by ID
export function getUserById(id: string): User | undefined {
  return usersStorage.find(u => u.id === id);
}

// Add user
export async function addUser(user: User, env?: any): Promise<void> {
  usersStorage.push(user);
  
  // Also save directly to D1 if available (more efficient than saving all)
  if (env?.DB) {
    try {
      await env.DB.prepare(`
        INSERT INTO email_auth_users (id, email, password_hash, created_at)
        VALUES (?, ?, ?, ?)
      `).bind(user.id, user.email, user.passwordHash, user.createdAt).run();
    } catch (error) {
      console.error('Error adding user to D1:', error);
      // Fallback to saving all users
      await saveUsers(env);
    }
  } else {
    await saveUsers(env);
  }
}

// Update user
export async function updateUser(userId: string, updates: Partial<User>, env?: any): Promise<void> {
  const index = usersStorage.findIndex(u => u.id === userId);
  if (index !== -1) {
    usersStorage[index] = { ...usersStorage[index], ...updates };
    
    // Update in D1 if available
    if (env?.DB && updates) {
      try {
        const setClause = Object.keys(updates)
          .map(key => {
            if (key === 'passwordHash') return 'password_hash = ?';
            if (key === 'createdAt') return 'created_at = ?';
            return `${key} = ?`;
          })
          .join(', ');
        const values = Object.values(updates);
        
        await env.DB.prepare(`
          UPDATE email_auth_users 
          SET ${setClause}
          WHERE id = ?
        `).bind(...values, userId).run();
      } catch (error) {
        console.error('Error updating user in D1:', error);
        await saveUsers(env);
      }
    } else {
      await saveUsers(env);
    }
  }
}

// Delete user
export async function deleteUser(userId: string, env?: any): Promise<void> {
  usersStorage = usersStorage.filter(u => u.id !== userId);
  
  // Delete from D1 if available
  if (env?.DB) {
    try {
      await env.DB.prepare("DELETE FROM email_auth_users WHERE id = ?").bind(userId).run();
    } catch (error) {
      console.error('Error deleting user from D1:', error);
      await saveUsers(env);
    }
  } else {
    await saveUsers(env);
  }
}

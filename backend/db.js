const { Pool } = require('pg');
require('dotenv').config();

// Usar DATABASE_URL de Railway
const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: false
});

// Función para crear tablas automáticamente
const initDB = async () => {
    const client = await pool.connect();
    try {
        await client.query(`
            CREATE TABLE IF NOT EXISTS usuarios (
                id SERIAL PRIMARY KEY,
                username VARCHAR(50) UNIQUE NOT NULL,
                email VARCHAR(100) UNIQUE NOT NULL,
                password VARCHAR(255) NOT NULL,
                foto_perfil_url TEXT,
                fecha_registro TIMESTAMP DEFAULT now()
            );
            
            CREATE TABLE IF NOT EXISTS categorias (
                id SERIAL PRIMARY KEY,
                nombre VARCHAR(50) UNIQUE NOT NULL
            );
            
            CREATE TABLE IF NOT EXISTS libros (
                id SERIAL PRIMARY KEY,
                titulo VARCHAR(150) NOT NULL,
                autor VARCHAR(100) NOT NULL,
                descripcion TEXT,
                imagen_url TEXT,
                estado VARCHAR(20) DEFAULT 'disponible',
                id_categoria INTEGER REFERENCES categorias(id),
                id_propietario INTEGER REFERENCES usuarios(id)
            );
            
            CREATE TABLE IF NOT EXISTS intercambios (
                id SERIAL PRIMARY KEY,
                id_libro INTEGER REFERENCES libros(id),
                id_usuario_solicitante INTEGER REFERENCES usuarios(id),
                estado VARCHAR(20) DEFAULT 'pendiente',
                fecha_creacion TIMESTAMP DEFAULT now()
            );
            
            CREATE TABLE IF NOT EXISTS mensajes (
                id SERIAL PRIMARY KEY,
                id_emisor INTEGER REFERENCES usuarios(id),
                contenido TEXT NOT NULL,
                fecha_envio TIMESTAMP DEFAULT now(),
                id_libro INTEGER REFERENCES libros(id)
            );
            
            CREATE TABLE IF NOT EXISTS notificaciones (
                id SERIAL PRIMARY KEY,
                id_usuario INTEGER REFERENCES usuarios(id),
                titulo VARCHAR(100),
                mensaje TEXT,
                leido BOOLEAN DEFAULT false,
                fecha_creacion TIMESTAMP DEFAULT now()
            );
            
            INSERT INTO categorias (nombre) VALUES 
            ('Terror'), ('Ciencia Ficción'), ('Romance'), ('Programación'), ('Aventura')
            ON CONFLICT (nombre) DO NOTHING;
            
            INSERT INTO usuarios (username, email, password) VALUES 
            ('admin', 'admin@libroswap.com', '$2a$10$8K1p/9h2W7S6S8S9S0S1S.uH8G7F6E5D4C3B2A1Z0Y9X8W7V6U5T4')
            ON CONFLICT (email) DO NOTHING;
        `);
        console.log('Tablas creadas correctamente');
    } catch (err) {
        console.error('Error al crear tablas:', err.message);
    } finally {
        client.release();
    }
};

initDB();

pool.connect((err, client, release) => {
    if (err) {
        console.error('Error de conexión:', err.message);
        return;
    }
    console.log('Conexión exitosa a PostgreSQL');
    release();
});

module.exports = pool;
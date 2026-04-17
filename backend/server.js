const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const cloudinary = require('cloudinary').v2;
const { CloudinaryStorage } = require('multer-storage-cloudinary');
require('dotenv').config();

const pool = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static('public'));

// Cloudinary desde variables de entorno
cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
});

// Storage con ml_default
const storage = new CloudinaryStorage({
    cloudinary: cloudinary,
    params: {
        folder: 'libros_swap',
        upload_preset: 'ml_default',
        allowed_formats: ['jpg', 'png', 'jpeg', 'webp'],
    }
});
const upload = multer({ storage: storage });

const JWT_SECRET = process.env.JWT_SECRET || 'libroswab_secret_key_2025';

const authenticateToken = (req, res, next) => {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    if (!token) return res.status(401).json({ error: 'Token no proporcionado' });
    jwt.verify(token, JWT_SECRET, (err, user) => {
        if (err) return res.status(403).json({ error: 'Token inválido' });
        req.user = user;
        next();
    });
};

// ==================== RUTAS DE USUARIOS ====================

app.post('/api/register', async (req, res) => {
    const { username, email, password } = req.body;
    if (!username || !email || !password) {
        return res.status(400).json({ error: 'Todos los campos son obligatorios' });
    }
    try {
        const hashedPassword = await bcrypt.hash(password, 10);
        const result = await pool.query(
            'INSERT INTO usuarios (username, email, password) VALUES ($1, $2, $3) RETURNING id, username, email',
            [username, email, hashedPassword]
        );
        const user = result.rows[0];
        const token = jwt.sign({ id: user.id, username: user.username, email: user.email }, JWT_SECRET, { expiresIn: '7d' });
        res.json({ success: true, user, token });
    } catch (error) {
        if (error.code === '23505') {
            res.status(400).json({ error: 'El usuario o email ya existe' });
        } else {
            res.status(500).json({ error: 'Error al registrar usuario' });
        }
    }
});

app.post('/api/login', async (req, res) => {
    const { email, password } = req.body;
    try {
        const result = await pool.query('SELECT id, username, email, password FROM usuarios WHERE email = $1', [email]);
        if (result.rows.length === 0) return res.status(401).json({ error: 'Credenciales inválidas' });
        const user = result.rows[0];
        const validPassword = await bcrypt.compare(password, user.password);
        if (!validPassword) return res.status(401).json({ error: 'Credenciales inválidas' });
        const token = jwt.sign({ id: user.id, username: user.username, email: user.email }, JWT_SECRET, { expiresIn: '7d' });
        res.json({ success: true, user: { id: user.id, username: user.username, email: user.email }, token });
    } catch (error) {
        res.status(500).json({ error: 'Error al iniciar sesión' });
    }
});

app.get('/api/categorias', async (req, res) => {
    try {
        const result = await pool.query('SELECT id, nombre FROM categorias ORDER BY nombre');
        res.json(result.rows);
    } catch (error) {
        res.status(500).json({ error: 'Error al obtener categorías' });
    }
});

// ==================== CRUD DE LIBROS ====================

// READ - Obtener todos los libros
app.get('/api/libros', async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT l.id, l.titulo, l.autor, l.descripcion, l.imagen_url, l.estado,
                   c.nombre as categoria_nombre,
                   u.id as propietario_id, u.username as propietario_nombre
            FROM libros l
            LEFT JOIN categorias c ON l.id_categoria = c.id
            LEFT JOIN usuarios u ON l.id_propietario = u.id
            ORDER BY l.id DESC
        `);
        const libros = result.rows.map(row => ({
            id: row.id,
            title: row.titulo,
            author: row.autor,
            description: row.descripcion || '',
            image: row.imagen_url || 'https://via.placeholder.com/400x500?text=Sin+Imagen',
            status: row.estado === 'disponible' ? 'available' : 'unavailable',
            category: row.categoria_nombre || 'General',
            owner: row.propietario_nombre || 'Usuario',
            ownerId: row.propietario_id
        }));
        res.json(libros);
    } catch (error) {
        res.status(500).json({ error: 'Error al obtener libros' });
    }
});

// READ - Obtener un libro específico
app.get('/api/libros/:id', async (req, res) => {
    const { id } = req.params;
    try {
        const result = await pool.query(`
            SELECT l.id, l.titulo, l.autor, l.descripcion, l.imagen_url, l.estado,
                   c.nombre as categoria_nombre, c.id as categoria_id,
                   u.id as propietario_id, u.username as propietario_nombre
            FROM libros l
            LEFT JOIN categorias c ON l.id_categoria = c.id
            LEFT JOIN usuarios u ON l.id_propietario = u.id
            WHERE l.id = $1
        `, [id]);
        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Libro no encontrado' });
        }
        const row = result.rows[0];
        const libro = {
            id: row.id,
            title: row.titulo,
            author: row.autor,
            description: row.descripcion || '',
            image: row.imagen_url || 'https://via.placeholder.com/400x500?text=Sin+Imagen',
            status: row.estado === 'disponible' ? 'available' : 'unavailable',
            category: row.categoria_nombre || 'General',
            categoryId: row.categoria_id,
            owner: row.propietario_nombre || 'Usuario',
            ownerId: row.propietario_id
        };
        res.json(libro);
    } catch (error) {
        res.status(500).json({ error: 'Error al obtener libro' });
    }
});

// CREATE - Subir nuevo libro (archivo via multer → Cloudinary)
app.post('/api/libros', authenticateToken, upload.single('imagen'), async (req, res) => {
    const { titulo, autor, descripcion, id_categoria } = req.body;

    if (!titulo || !autor) {
        return res.status(400).json({ error: 'Título y autor son obligatorios' });
    }

    try {
        if (!req.file) {
            return res.status(400).json({ error: 'Debes subir una imagen' });
        }
        const imagenUrl = req.file.path;
        
        // Validar que la categoría existe
        let categoriaId = null;
        if (id_categoria && id_categoria !== 'null' && id_categoria !== '') {
            categoriaId = parseInt(id_categoria);
            const catCheck = await pool.query('SELECT id FROM categorias WHERE id = $1', [categoriaId]);
            if (catCheck.rows.length === 0) {
                return res.status(400).json({ error: 'La categoría seleccionada no existe' });
            }
        }
        
        const result = await pool.query(
            `INSERT INTO libros (titulo, autor, descripcion, imagen_url, estado, id_categoria, id_propietario) 
             VALUES ($1, $2, $3, $4, 'disponible', $5, $6) RETURNING *`,
            [titulo, autor, descripcion, imagenUrl, categoriaId, req.user.id]
        );
        
        res.json({ success: true, libro: result.rows[0] });
    } catch (error) {
        console.error('Error:', error);
        res.status(500).json({ error: 'Error al subir libro: ' + error.message });
    }
});

// UPDATE - Actualizar libro (solo el dueño puede)
app.put('/api/libros/:id', authenticateToken, async (req, res) => {
    const { id } = req.params;
    const { titulo, autor, descripcion, id_categoria, estado } = req.body;
    
    try {
        // Verificar que el usuario es el dueño del libro
        const checkResult = await pool.query(
            'SELECT id_propietario FROM libros WHERE id = $1',
            [id]
        );
        
        if (checkResult.rows.length === 0) {
            return res.status(404).json({ error: 'Libro no encontrado' });
        }
        
        if (checkResult.rows[0].id_propietario !== req.user.id) {
            return res.status(403).json({ error: 'No tienes permiso para modificar este libro' });
        }
        
        // Validar categoría si viene
        let categoriaId = null;
        if (id_categoria && id_categoria !== 'null' && id_categoria !== '') {
            categoriaId = parseInt(id_categoria);
            const catCheck = await pool.query('SELECT id FROM categorias WHERE id = $1', [categoriaId]);
            if (catCheck.rows.length === 0) {
                return res.status(400).json({ error: 'La categoría seleccionada no existe' });
            }
        }
        
        const result = await pool.query(
            `UPDATE libros 
             SET titulo = COALESCE($1, titulo),
                 autor = COALESCE($2, autor),
                 descripcion = COALESCE($3, descripcion),
                 id_categoria = COALESCE($4, id_categoria),
                 estado = COALESCE($5, estado)
             WHERE id = $6 AND id_propietario = $7
             RETURNING *`,
            [titulo || null, autor || null, descripcion || null, categoriaId, estado || null, id, req.user.id]
        );
        
        res.json({ success: true, libro: result.rows[0] });
    } catch (error) {
        console.error('Error al actualizar libro:', error);
        res.status(500).json({ error: 'Error al actualizar libro' });
    }
});

// DELETE - Eliminar libro (solo el dueño puede)
app.delete('/api/libros/:id', authenticateToken, async (req, res) => {
    const { id } = req.params;
    
    try {
        // Verificar que el usuario es el dueño del libro
        const checkResult = await pool.query(
            'SELECT id_propietario, imagen_url FROM libros WHERE id = $1',
            [id]
        );
        
        if (checkResult.rows.length === 0) {
            return res.status(404).json({ error: 'Libro no encontrado' });
        }
        
        if (checkResult.rows[0].id_propietario !== req.user.id) {
            return res.status(403).json({ error: 'No tienes permiso para eliminar este libro' });
        }
        
        // Eliminar mensajes relacionados primero
        await pool.query('DELETE FROM mensajes WHERE id_libro = $1', [id]);
        
        // Eliminar intercambios relacionados
        await pool.query('DELETE FROM intercambios WHERE id_libro = $1', [id]);
        
        // Eliminar el libro
        await pool.query('DELETE FROM libros WHERE id = $1', [id]);
        
        // Opcional: Eliminar la imagen de Cloudinary
        const imagenUrl = checkResult.rows[0].imagen_url;
        if (imagenUrl && imagenUrl.includes('cloudinary')) {
            try {
                const publicId = imagenUrl.split('/').slice(-2).join('/').split('.')[0];
                await cloudinary.uploader.destroy(publicId);
            } catch (cloudinaryError) {
                console.error('Error al eliminar imagen de Cloudinary:', cloudinaryError);
            }
        }
        
        res.json({ success: true, message: 'Libro eliminado correctamente' });
    } catch (error) {
        console.error('Error al eliminar libro:', error);
        res.status(500).json({ error: 'Error al eliminar libro' });
    }
});

// ==================== RUTAS DE INTERCAMBIOS ====================

app.post('/api/intercambios', authenticateToken, async (req, res) => {
    const { id_libro } = req.body;
    try {
        const libroCheck = await pool.query('SELECT id, id_propietario, estado FROM libros WHERE id = $1', [id_libro]);
        if (libroCheck.rows.length === 0) return res.status(404).json({ error: 'Libro no encontrado' });
        const libro = libroCheck.rows[0];
        if (libro.id_propietario === req.user.id) return res.status(400).json({ error: 'No puedes solicitar tu propio libro' });
        if (libro.estado !== 'disponible') return res.status(400).json({ error: 'El libro ya no está disponible' });
        await pool.query(`INSERT INTO intercambios (id_libro, id_usuario_solicitante, estado) VALUES ($1, $2, 'pendiente')`, [id_libro, req.user.id]);
        await pool.query(`INSERT INTO notificaciones (id_usuario, titulo, mensaje) VALUES ($1, $2, $3)`, 
            [libro.id_propietario, 'Nueva solicitud', `${req.user.username} quiere intercambiar tu libro`]);
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ error: 'Error al crear solicitud' });
    }
});

app.get('/api/intercambios', authenticateToken, async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT i.*, l.titulo as libro_titulo, u.username as solicitante_nombre
            FROM intercambios i
            JOIN libros l ON i.id_libro = l.id
            JOIN usuarios u ON i.id_usuario_solicitante = u.id
            WHERE i.id_usuario_solicitante = $1 OR l.id_propietario = $1
            ORDER BY i.fecha_creacion DESC
        `, [req.user.id]);
        res.json(result.rows);
    } catch (error) {
        res.status(500).json({ error: 'Error al obtener intercambios' });
    }
});

app.put('/api/intercambios/:id', authenticateToken, async (req, res) => {
    const { id } = req.params;
    const { estado } = req.body;
    try {
        const result = await pool.query(
            `UPDATE intercambios SET estado = $1 WHERE id = $2 RETURNING *`,
            [estado, id]
        );
        if (result.rows.length === 0) return res.status(404).json({ error: 'Intercambio no encontrado' });
        
        if (estado === 'aceptado') {
            const intercambio = result.rows[0];
            await pool.query(`UPDATE libros SET estado = 'intercambiado' WHERE id = $1`, [intercambio.id_libro]);
        }
        
        res.json({ success: true, intercambio: result.rows[0] });
    } catch (error) {
        res.status(500).json({ error: 'Error al actualizar intercambio' });
    }
});

// ==================== RUTAS DE MENSAJES ====================

app.get('/api/mensajes/:id_libro', authenticateToken, async (req, res) => {
    const { id_libro } = req.params;
    try {
        const result = await pool.query(`
            SELECT m.*, u.username as emisor_nombre
            FROM mensajes m
            JOIN usuarios u ON m.id_emisor = u.id
            WHERE m.id_libro = $1
            ORDER BY m.fecha_envio ASC
        `, [id_libro]);
        res.json(result.rows);
    } catch (error) {
        res.status(500).json({ error: 'Error al obtener mensajes' });
    }
});

app.post('/api/mensajes', authenticateToken, async (req, res) => {
    const { id_libro, contenido } = req.body;
    if (!contenido || !id_libro) return res.status(400).json({ error: 'Contenido requerido' });
    try {
        const libroResult = await pool.query('SELECT id_propietario FROM libros WHERE id = $1', [id_libro]);
        const result = await pool.query(`INSERT INTO mensajes (id_libro, id_emisor, contenido) VALUES ($1, $2, $3) RETURNING *`, 
            [id_libro, req.user.id, contenido]);
        if (libroResult.rows[0] && libroResult.rows[0].id_propietario !== req.user.id) {
            await pool.query(`INSERT INTO notificaciones (id_usuario, titulo, mensaje) VALUES ($1, $2, $3)`,
                [libroResult.rows[0].id_propietario, 'Nuevo mensaje', `${req.user.username} te envió un mensaje`]);
        }
        res.json({ success: true, mensaje: result.rows[0] });
    } catch (error) {
        res.status(500).json({ error: 'Error al enviar mensaje' });
    }
});

// ==================== RUTAS DE NOTIFICACIONES ====================

app.get('/api/notificaciones', authenticateToken, async (req, res) => {
    try {
        const result = await pool.query(`SELECT * FROM notificaciones WHERE id_usuario = $1 ORDER BY fecha_creacion DESC LIMIT 50`, [req.user.id]);
        res.json(result.rows);
    } catch (error) {
        res.status(500).json({ error: 'Error al obtener notificaciones' });
    }
});

app.put('/api/notificaciones/:id/leer', authenticateToken, async (req, res) => {
    try {
        await pool.query(`UPDATE notificaciones SET leido = true WHERE id = $1 AND id_usuario = $2`, [req.params.id, req.user.id]);
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ error: 'Error al marcar notificación' });
    }
});

// ==================== INICIAR SERVIDOR ====================

app.listen(PORT, () => {
    console.log(`Servidor LibrosWab corriendo en http://localhost:${PORT}`);
    console.log(`Base de datos conectada`);
    console.log(`Cloudinary con preset: ml_default`);
    console.log(`CRUD completo: Create, Read, Update, Delete`);
});
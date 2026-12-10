// Window Anchor (antes «Colocador de ventanas»): recuerda en qué monitor, posición y tamaño va cada
// aplicación y coloca sus ventanas ahí en cuanto se abren.
//
// La disposición se guarda en ~/.config/window-anchor/layout.json (si no existe,
// se lee la antigua ~/.config/colocador-ventanas/disposicion.json y se migra al guardar).
// Los monitores se identifican por su conector (DP-2, HDMI-2...), no por su
// índice, para que la disposición sobreviva a cambios de orden.
//
// Espacios de trabajo: conjuntos con nombre de apps y posiciones que se abren
// de un clic. Las apps que ya están abiertas se traen y se colocan; las que
// faltan se lanzan y se colocan al aparecer su primera ventana.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {alSoltar, emparejar, esAppWebDeChrome, ordenDeApilado, ordenarParaAbrir, pasosSeguidos, seCierraEntera, siguientePaso} from './colocacion.js';

const NOMBRE = 'Window Anchor';
const RUTA_CONFIG = GLib.build_filenamev([
    GLib.get_user_config_dir(), 'window-anchor', 'layout.json',
]);
const RUTA_ANTIGUA = GLib.build_filenamev([
    GLib.get_user_config_dir(), 'colocador-ventanas', 'disposicion.json',
]);

const CONFIG_POR_DEFECTO = {
    colocarAlAbrir: true,
    // Algunas apps (Chrome, Electron...) se redimensionan solas justo después
    // de abrirse; la ventana se vigila hasta que aguanta en su sitio este tiempo
    // (nunca menos de ESTABLE_MS).
    reintentoMs: 400,
    apps: {},
    // nombre -> {apps: {clave: [entradas]}}
    espacios: {},
};

// Tiempo que esperamos a que aparezcan las ventanas de un espacio recién abierto.
const ESPERA_ESPACIO_US = 60 * GLib.USEC_PER_SEC;
// Tiempo que se da a una app recién arrancada para restaurar sus ventanas
// antes de abrir las que falten.
const ESPERA_RESTAURAR_S = 10;
// Mientras siguen llegando ventanas de un espacio (y hasta este tiempo después de
// la última), se reparten de nuevo cada vez que cambia su título: Chrome abre sus
// ventanas con un título provisional y pone el de la pestaña al cargarla.
const REEMPAREJAR_US = 10 * GLib.USEC_PER_SEC;
// Colocación de una ventana: cada cuánto se comprueba, cuánto tiene que aguantar
// en su sitio para darla por colocada y cuándo se deja de insistir.
const PASO_MS = 150;
const ESTABLE_MS = 3000;
const LIMITE_MS = 15000;
// Tras la última ventana que llega o cambia de sitio, cuánto se espera antes de
// volver a apilar las del espacio como al guardarlo.
const APILAR_MS = 500;
// Entre el arranque de una app del espacio y el de la siguiente. Si arrancan todas
// a la vez se pelean por la CPU justo mientras corren sus animaciones de apertura.
const ARRANQUE_MS = 300;

export default class WindowAnchor extends Extension {
    enable() {
        this._timeouts = new Set();
        // ventana -> id del temporizador que la está llevando a su sitio.
        this._ajustes = new Map();
        // clave de app -> grupo de un espacio que se está abriendo:
        // {entradas, miembros: [{ventana, entrada, idTitulo}], caduca, reemparejarHasta, congelado}.
        // Las entradas son las de las ventanas que aún no estaban abiertas.
        this._pendientes = new Map();
        // Ventanas creadas que aún no han dibujado su primer fotograma.
        this._sinMostrar = new WeakSet();
        // Espacio que se está abriendo, para apilar sus ventanas como al guardarlo:
        // {fijas: [{entrada, ventana}], grupos: [grupo], hasta, idTimeout}.
        this._apilado = null;
        this._config = this._cargarConfig();

        this._idCreada = global.display.connect('window-created',
            (_d, ventana) => this._alCrearVentana(ventana));

        // Si el usuario coge la ventana con el ratón o el teclado, manda él.
        this._idAgarre = global.display.connect('grab-op-begin',
            (_d, ventana) => {
                this._cancelarAjuste(ventana);
                if (this._colocadasDelEspacio().some(c => c.ventana === ventana))
                    this._dejarDeApilar();
                for (const grupo of this._pendientes.values()) {
                    if (grupo.miembros.some(m => m.ventana === ventana))
                        grupo.congelado = true;
                }
            });

        this._crearIndicador();
    }

    disable() {
        if (this._idCreada) {
            global.display.disconnect(this._idCreada);
            this._idCreada = null;
        }
        if (this._idAgarre) {
            global.display.disconnect(this._idAgarre);
            this._idAgarre = null;
        }
        for (const ventana of [...this._ajustes.keys()])
            this._cancelarAjuste(ventana);
        this._ajustes = null;
        for (const id of this._timeouts)
            GLib.source_remove(id);
        this._timeouts = null;
        this._dejarDeApilar();
        for (const [clave, grupo] of [...this._pendientes])
            this._cerrarGrupo(clave, grupo);
        this._pendientes = null;
        this._sinMostrar = null;

        this._dialogo?.close();
        this._dialogo = null;
        this._indicador?.destroy();
        this._indicador = null;
        this._seccionEspacios = null;
        this._config = null;
    }

    // ---------------------------------------------------------------- config

    _cargarConfig() {
        try {
            const ruta = GLib.file_test(RUTA_CONFIG, GLib.FileTest.EXISTS) ||
                !GLib.file_test(RUTA_ANTIGUA, GLib.FileTest.EXISTS) ? RUTA_CONFIG : RUTA_ANTIGUA;
            const [, bytes] = Gio.File.new_for_path(ruta).load_contents(null);
            const datos = JSON.parse(new TextDecoder().decode(bytes));
            return {
                ...CONFIG_POR_DEFECTO, ...datos,
                apps: datos.apps ?? {},
                espacios: datos.espacios ?? {},
            };
        } catch (e) {
            if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
                this._avisar(`No se pudo leer ${RUTA_CONFIG}: ${e.message}`);
            return JSON.parse(JSON.stringify(CONFIG_POR_DEFECTO));
        }
    }

    _guardarConfig() {
        const archivo = Gio.File.new_for_path(RUTA_CONFIG);
        try {
            archivo.get_parent().make_directory_with_parents(null);
        } catch (e) {
            if (!e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.EXISTS))
                throw e;
        }
        const texto = `${JSON.stringify(this._config, null, 2)}\n`;
        archivo.replace_contents(new TextEncoder().encode(texto), null, false,
            Gio.FileCreateFlags.REPLACE_DESTINATION, null);
    }

    // -------------------------------------------------------------- monitores

    _conectorDeIndice(indice) {
        const gestor = global.backend.get_monitor_manager();
        for (const logico of gestor.get_logical_monitors()) {
            if (logico.get_number() === indice)
                return logico.get_monitors()[0]?.get_connector() ?? null;
        }
        return null;
    }

    _indiceDeConector(conector) {
        if (!conector)
            return -1;
        return global.backend.get_monitor_manager().get_monitor_for_connector(conector);
    }

    // --------------------------------------------------------------- ventanas

    // Ventanas principales: normales o diálogos sin ventana padre (que se
    // comportan como ventanas sueltas). Nunca menús, tooltips ni diálogos hijos.
    _esVentanaColocable(ventana) {
        const TIPOS = [
            Meta.WindowType.NORMAL,
            Meta.WindowType.DIALOG,
            Meta.WindowType.MODAL_DIALOG,
        ];
        return ventana &&
            TIPOS.includes(ventana.get_window_type()) &&
            !ventana.get_transient_for() &&
            !ventana.is_skip_taskbar();
    }

    _claveApp(ventana) {
        const app = Shell.WindowTracker.get_default().get_window_app(ventana);
        const id = app?.get_id();
        // Las ventanas sin .desktop reciben ids tipo "window:123", que no son estables.
        if (id && !id.startsWith('window:'))
            return id;
        const clase = ventana.get_wm_class();
        return clase ? `wmclass:${clase}` : null;
    }

    _ventanasAbiertas() {
        return global.get_window_actors()
            .map(actor => actor.get_meta_window())
            .filter(v => this._esVentanaColocable(v))
            .sort((a, b) => a.get_stable_sequence() - b.get_stable_sequence());
    }

    _alCrearVentana(ventana) {
        // Aunque la colocación automática esté desactivada, hay que atender a
        // las ventanas de un espacio de trabajo que se está abriendo.
        if (!this._config.colocarAlAbrir && !this._pendientes.size)
            return;

        const actor = ventana.get_compositor_private();
        if (!actor) {
            this._colocarNueva(ventana);
            return;
        }
        // Normalmente se espera al primer fotograma: antes, en Wayland, la ventana
        // puede no tener app asociada ni tamaño definitivo. Pero si ya se sabe que
        // es de un espacio que se está abriendo, se coloca ya: así su animación de
        // apertura empieza en su sitio y no salta a mitad.
        this._sinMostrar.add(ventana);
        const yaEnGrupo = this._esVentanaColocable(ventana) && this._unirAGrupo(ventana);
        const id = actor.connect('first-frame', () => {
            actor.disconnect(id);
            this._sinMostrar?.delete(ventana);
            if (!yaEnGrupo)
                this._colocarNueva(ventana);
            else if (!this._esVentanaColocable(ventana))
                this._sacarDeGrupos(ventana);
        });
    }

    // Una ventana que se unió a un grupo antes de mostrarse y resultó ser un
    // diálogo o similar: deja su hueco libre.
    _sacarDeGrupos(ventana) {
        this._cancelarAjuste(ventana);
        for (const grupo of this._pendientes?.values() ?? []) {
            const m = grupo.miembros.find(x => x.ventana === ventana);
            if (!m)
                continue;
            this._soltarMiembro(m);
            grupo.miembros = grupo.miembros.filter(x => x !== m);
            this._reemparejar(grupo);
        }
    }

    _colocarNueva(ventana) {
        // El tipo y el padre pueden cambiar entre la creación y el primer fotograma.
        if (!this._config || !this._esVentanaColocable(ventana))
            return;
        if (this._unirAGrupo(ventana) || !this._config.colocarAlAbrir)
            return;
        const entrada = this._entradaPara(ventana, {excluirPropia: true});
        if (!entrada)
            return;
        // Si nace arrastrándose (una pestaña de Chrome sacada a su propia
        // ventana), no se toca hasta que se suelta: ver alSoltar.
        if (!this._botonPulsado()) {
            this._aplicar(ventana, entrada);
            return;
        }
        const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, PASO_MS, () => {
            const accion = alSoltar({
                viva: !!ventana.get_compositor_private(),
                botonPulsado: this._botonPulsado(),
                maximizado: ventana.get_maximize_flags(),
            });
            if (accion === 'esperar')
                return GLib.SOURCE_CONTINUE;
            this._timeouts?.delete(id);
            if (accion === 'colocar')
                this._aplicar(ventana, entrada);
            return GLib.SOURCE_REMOVE;
        });
        this._timeouts.add(id);
    }

    _botonPulsado() {
        const [, , mods] = global.get_pointer();
        return (mods & Clutter.ModifierType.BUTTON1_MASK) !== 0;
    }

    // -------------------------------------------- ventanas de un espacio abriéndose

    _abrirGrupo(clave, entradas, caduca) {
        const anterior = this._pendientes.get(clave);
        if (anterior)
            this._cerrarGrupo(clave, anterior);
        const grupo = {entradas, miembros: [], caduca, reemparejarHasta: 0, congelado: false};
        this._pendientes.set(clave, grupo);
        const espera = Math.ceil((caduca + REEMPAREJAR_US - GLib.get_monotonic_time()) / 1000);
        const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, espera, () => {
            this._timeouts?.delete(id);
            this._cerrarGrupo(clave, grupo);
            return GLib.SOURCE_REMOVE;
        });
        this._timeouts.add(id);
        return grupo;
    }

    _cerrarGrupo(clave, grupo) {
        for (const m of grupo.miembros)
            this._soltarMiembro(m);
        grupo.miembros = [];
        grupo.entradas = [];
        if (this._pendientes?.get(clave) === grupo)
            this._pendientes.delete(clave);
    }

    _faltanEnGrupo(clave) {
        const grupo = this._pendientes?.get(clave);
        if (!grupo)
            return 0;
        this._podarGrupo(grupo);
        return grupo.entradas.length - grupo.miembros.length;
    }

    // Quita del grupo las ventanas ya cerradas, para que su hueco se pueda rellenar.
    _podarGrupo(grupo) {
        const vivos = [];
        for (const m of grupo.miembros) {
            if (m.ventana.get_compositor_private())
                vivos.push(m);
            else
                this._soltarMiembro(m);
        }
        grupo.miembros = vivos;
    }

    _soltarMiembro(m) {
        // La ventana puede estar ya destruida: entonces su señal ya no existe.
        try {
            m.ventana.disconnect(m.idTitulo);
        } catch (e) {}
    }

    // Si la ventana es de una app de un espacio que se está abriendo y aún le
    // faltan ventanas, la mete en su grupo y la coloca. Devuelve si lo ha hecho.
    _unirAGrupo(ventana) {
        const clave = this._claveApp(ventana);
        const grupo = clave && this._pendientes.get(clave);
        const ahora = GLib.get_monotonic_time();
        if (!grupo || ahora > grupo.caduca || this._faltanEnGrupo(clave) <= 0)
            return false;
        const miembro = {ventana, entrada: -1};
        miembro.idTitulo = ventana.connect('notify::title', () => this._reemparejar(grupo));
        grupo.miembros.push(miembro);
        grupo.reemparejarHasta = ahora + REEMPAREJAR_US;
        this._reemparejar(grupo);
        return true;
    }

    // Reparte las ventanas del grupo entre sus entradas según su título (ver
    // emparejar en colocacion.js) y mueve las que cambian de entrada.
    _reemparejar(grupo) {
        this._podarGrupo(grupo);
        // Si el usuario ya ha movido alguna a mano, manda él.
        if (grupo.congelado || GLib.get_monotonic_time() > grupo.reemparejarHasta)
            return;
        const asignacion = emparejar(
            grupo.entradas.map(e => e.tituloVentana),
            grupo.miembros.map(m => m.ventana.get_title() ?? ''));
        let cambia = false;
        grupo.miembros.forEach((m, i) => {
            const j = asignacion[i];
            if (j < 0 || j === m.entrada)
                return;
            m.entrada = j;
            cambia = true;
            this._aplicar(m.ventana, grupo.entradas[j]);
        });
        // Solo si alguna ventana llega o cambia de entrada: un simple cambio de
        // título no debe volver a quitarle el foco a lo que esté usando el usuario.
        if (cambia)
            this._programarApilado();
    }

    // Elige qué entrada guardada corresponde a esta ventana:
    // 1) una entrada cuyo "titulo" (expresión regular) coincida con el título;
    // 2) si no, por orden de apertura: la 2ª ventana de la app usa la 2ª entrada, etc.
    _entradaPara(ventana, {excluirPropia}) {
        const clave = this._claveApp(ventana);
        const entradas = clave ? this._config.apps[clave] : null;
        if (!entradas?.length)
            return null;

        const titulo = ventana.get_title() ?? '';
        const porTitulo = entradas.find(e => e.titulo && this._coincide(e.titulo, titulo));
        if (porTitulo)
            return porTitulo;

        const sinTitulo = entradas.filter(e => !e.titulo);
        if (!sinTitulo.length)
            return null;

        const hermanas = this._ventanasAbiertas()
            .filter(v => this._claveApp(v) === clave)
            .filter(v => !excluirPropia || v !== ventana);
        const posicion = excluirPropia
            ? hermanas.length
            : hermanas.indexOf(ventana);
        return sinTitulo[Math.min(Math.max(posicion, 0), sinTitulo.length - 1)];
    }

    _coincide(patron, texto) {
        try {
            return new RegExp(patron).test(texto);
        } catch {
            return texto.includes(patron);
        }
    }

    // Lleva la ventana al sitio de la entrada, paso a paso (ver colocacion.js), y
    // la vigila un rato por si la app se mueve o se maximiza ella sola.
    _aplicar(ventana, entrada) {
        if (this._indiceDeConector(entrada.monitor) < 0 || ventana.is_fullscreen())
            return false;

        this._cancelarAjuste(ventana);
        const estable = Math.max(ESTABLE_MS, this._config.reintentoMs);
        const inicio = GLib.get_monotonic_time();
        let bienDesde = null;
        const comprobar = () => {
            const ahora = GLib.get_monotonic_time();
            const indice = this._indiceDeConector(entrada.monitor);
            if (!ventana.get_compositor_private() || ventana.is_fullscreen() || indice < 0)
                return false;
            if (this._darPaso(ventana, entrada, indice))
                bienDesde = null;
            else
                bienDesde ??= ahora;
            if (bienDesde !== null && ahora - bienDesde >= estable * 1000)
                return false;
            return ahora - inicio < (estable + LIMITE_MS) * 1000;
        };

        comprobar();
        const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, PASO_MS, () => {
            if (comprobar())
                return GLib.SOURCE_CONTINUE;
            this._ajustes?.delete(ventana);
            return GLib.SOURCE_REMOVE;
        });
        this._ajustes.set(ventana, id);
        return true;
    }

    _cancelarAjuste(ventana) {
        const id = this._ajustes?.get(ventana);
        if (!id)
            return;
        GLib.source_remove(id);
        this._ajustes.delete(ventana);
    }

    // Pide a la ventana lo siguiente que le falta (o todo de una vez, si aún no
    // se ve). Devuelve false si ya está bien.
    _darPaso(ventana, entrada, indice) {
        const g = global.display.get_monitor_geometry(indice);
        const ancho = Math.min(entrada.ancho, g.width);
        const alto = Math.min(entrada.alto, g.height);
        const x = g.x + Math.min(Math.max(entrada.x, 0), g.width - ancho);
        const y = g.y + Math.min(Math.max(entrada.y, 0), g.height - alto);
        const r = ventana.get_frame_rect();
        const estado = {
            monitor: ventana.get_monitor(),
            maximizado: ventana.get_maximize_flags(),
            rect: {x: r.x, y: r.y, ancho: r.width, alto: r.height},
        };
        const destino = {monitor: indice, maximizada: !!entrada.maximizada, rect: {x, y, ancho, alto}};
        const pasos = this._sinMostrar?.has(ventana)
            ? pasosSeguidos(estado, destino)
            : [siguientePaso(estado, destino)].filter(p => p);

        for (const paso of pasos) {
            if (paso === 'desmaximizar') {
                ventana.unmaximize();
            } else if (paso === 'mover') {
                if (ventana.get_monitor() !== indice)
                    ventana.move_to_monitor(indice);
                ventana.move_resize_frame(false, x, y, ancho, alto);
            } else if (paso === 'maximizar') {
                ventana.maximize();
            }
        }
        return pasos.length > 0;
    }

    _describir(ventana) {
        const indice = ventana.get_monitor();
        const conector = this._conectorDeIndice(indice);
        if (!conector)
            return null;
        const g = global.display.get_monitor_geometry(indice);
        const r = ventana.get_frame_rect();
        return {
            monitor: conector,
            x: r.x - g.x,
            y: r.y - g.y,
            ancho: r.width,
            alto: r.height,
            maximizada: ventana.is_maximized(),
        };
    }

    // ---------------------------------------------------------------- acciones

    _guardarTodas() {
        const porApp = new Map();
        for (const ventana of this._ventanasAbiertas()) {
            const clave = this._claveApp(ventana);
            if (!clave)
                continue;
            if (!porApp.has(clave))
                porApp.set(clave, []);
            porApp.get(clave).push(ventana);
        }

        // Las apps que ahora no están abiertas conservan lo que tenían guardado.
        for (const [clave, ventanas] of porApp) {
            const anteriores = this._config.apps[clave] ?? [];
            const conTitulo = anteriores.filter(e => e.titulo);
            const nuevas = [];
            for (const ventana of ventanas) {
                const desc = this._describir(ventana);
                if (!desc)
                    continue;
                const regla = conTitulo.find(e => this._coincide(e.titulo, ventana.get_title() ?? ''));
                if (regla)
                    Object.assign(regla, desc);
                else
                    nuevas.push(desc);
            }
            this._config.apps[clave] = [...conTitulo, ...nuevas];
        }
        this._guardarConfig();
        this._avisar(`Disposición guardada (${porApp.size} aplicaciones abiertas).`);
    }

    _ventanaActiva() {
        const ventana = global.display.get_focus_window();
        return this._esVentanaColocable(ventana) ? ventana : null;
    }

    _guardarActiva() {
        const ventana = this._ventanaActiva();
        const clave = ventana && this._claveApp(ventana);
        const desc = clave && this._describir(ventana);
        if (!desc) {
            this._avisar('No hay ninguna ventana activa que se pueda guardar.');
            return;
        }
        const entradas = this._config.apps[clave] ?? [];
        const actual = this._entradaPara(ventana, {excluirPropia: false});
        if (actual)
            Object.assign(actual, desc);
        else
            entradas.push(desc);
        this._config.apps[clave] = entradas;
        this._guardarConfig();
        this._avisar(`Guardada la posición de «${ventana.get_title()}» en ${desc.monitor}.`);
    }

    _olvidarActiva() {
        const ventana = this._ventanaActiva();
        const clave = ventana && this._claveApp(ventana);
        if (!clave || !this._config.apps[clave]) {
            this._avisar('Esa aplicación no tiene ninguna posición guardada.');
            return;
        }
        delete this._config.apps[clave];
        this._guardarConfig();
        this._avisar(`Olvidada la posición de ${clave}.`);
    }

    _recolocarTodas() {
        let n = 0;
        for (const ventana of this._ventanasAbiertas()) {
            const entrada = this._entradaPara(ventana, {excluirPropia: false});
            if (entrada && this._aplicar(ventana, entrada))
                n++;
        }
        this._avisar(`${n} ventanas recolocadas.`);
    }

    _avisar(texto) {
        Main.notify(NOMBRE, texto);
    }

    // ------------------------------------------------------- espacios de trabajo

    _guardarEspacio(nombre) {
        const apps = {};
        const ventanas = this._ventanasAbiertas();
        // De abajo (0) a arriba, para volver a apilarlas igual (ver ordenDeApilado).
        const apiladas = global.display.sort_windows_by_stacking(ventanas);
        for (const ventana of ventanas) {
            const clave = this._claveApp(ventana);
            const desc = clave && this._describir(ventana);
            if (!desc)
                continue;
            // Para reconocer cada ventana al reabrir el espacio (ver emparejar).
            desc.tituloVentana = ventana.get_title() ?? '';
            desc.capa = apiladas.indexOf(ventana);
            (apps[clave] ??= []).push(desc);
        }
        const n = Object.keys(apps).length;
        if (!n) {
            this._avisar('No hay ventanas abiertas que guardar en el espacio.');
            return;
        }
        const existia = nombre in this._config.espacios;
        this._config.espacios[nombre] = {apps};
        this._guardarConfig();
        this._reconstruirEspacios();
        this._avisar(`Espacio «${nombre}» ${existia ? 'actualizado' : 'guardado'} (${n} aplicaciones).`);
    }

    _borrarEspacio(nombre) {
        delete this._config.espacios[nombre];
        this._guardarConfig();
        this._reconstruirEspacios();
        this._avisar(`Espacio «${nombre}» borrado.`);
    }

    _abrirEspacio(nombre) {
        const espacio = this._config.espacios[nombre];
        if (!espacio)
            return;

        const sistema = Shell.AppSystem.get_default();
        const escritorio = global.workspace_manager.get_active_workspace();
        const abiertas = this._ventanasAbiertas();
        const caduca = GLib.get_monotonic_time() + ESPERA_ESPACIO_US;
        let colocadas = 0, lanzadas = 0;
        const sinLanzar = [];
        // Si se arranca Chrome, restaurará él mismo las apps web que tenía abiertas.
        let arrancaChrome = false;
        // Lo que lanza apps o ventanas va a una cola que se va soltando poco a poco.
        const cola = [];
        this._dejarDeApilar();
        const apilado = {fijas: [], grupos: [], hasta: caduca + REEMPAREJAR_US, idTimeout: 0};
        this._apilado = apilado;

        const apps = espacio.apps ?? {};
        for (const clave of ordenarParaAbrir(Object.keys(apps))) {
            const entradas = apps[clave];
            // Las ventanas que ya están abiertas se traen al escritorio actual y
            // cada una va a la entrada de título más parecido (si no, por orden).
            const propias = abiertas.filter(v => this._claveApp(v) === clave);
            const asignacion = emparejar(entradas.map(e => e.tituloVentana),
                propias.map(v => v.get_title() ?? ''));
            const usadas = new Set();
            propias.forEach((ventana, i) => {
                const j = asignacion[i];
                if (j < 0)
                    return;
                usadas.add(j);
                apilado.fijas.push({entrada: entradas[j], ventana});
                if (!ventana.is_on_all_workspaces())
                    ventana.change_workspace(escritorio);
                if (ventana.minimized)
                    ventana.unminimize();
                if (this._aplicar(ventana, entradas[j]))
                    colocadas++;
            });

            const faltan = entradas.filter((_e, j) => !usadas.has(j));
            if (!faltan.length)
                continue;
            const app = clave.startsWith('wmclass:') ? null : sistema.lookup_app(clave);
            if (!app) {
                sinLanzar.push(clave.replace(/^wmclass:/, ''));
                continue;
            }
            apilado.grupos.push(this._abrirGrupo(clave, faltan, caduca));
            if (!propias.length && !app.get_n_windows() && arrancaChrome && esAppWebDeChrome(clave)) {
                this._abrirSiFaltan(app, clave);
            } else if (!propias.length && !app.get_n_windows()) {
                cola.push(() => this._arrancarApp(app, clave));
                arrancaChrome ||= clave.startsWith('google-chrome');
            } else
                for (let i = 0; i < faltan.length; i++)
                    cola.push(() => app.open_new_window(-1));
            lanzadas += faltan.length;
        }

        this._soltarCola(cola);
        this._programarApilado();
        let texto = `Espacio «${nombre}»: ${lanzadas} ventanas lanzadas, ${colocadas} recolocadas.`;
        if (sinLanzar.length)
            texto += ` No se pudieron lanzar (sin .desktop): ${sinLanzar.join(', ')}.`;
        this._avisar(texto);
    }

    // Ventanas del espacio que se está abriendo, cada una con la capa de su entrada.
    // Las de grupo se leen en cada momento porque pueden cambiar de entrada.
    _colocadasDelEspacio() {
        const a = this._apilado;
        if (!a)
            return [];
        const colocadas = a.fijas.map(f => ({capa: f.entrada.capa, ventana: f.ventana}));
        for (const grupo of a.grupos) {
            for (const m of grupo.miembros) {
                if (m.entrada >= 0 && grupo.entradas[m.entrada])
                    colocadas.push({capa: grupo.entradas[m.entrada].capa, ventana: m.ventana});
            }
        }
        return colocadas.filter(c => c.ventana.get_compositor_private());
    }

    // Cada ventana nueva sale encima de las demás; cuando dejan de llegar
    // (APILAR_MS sin cambios) se suben todas en el orden guardado y la de arriba
    // se queda con el foco.
    _programarApilado() {
        const a = this._apilado;
        if (!a)
            return;
        if (GLib.get_monotonic_time() > a.hasta) {
            this._dejarDeApilar();
            return;
        }
        if (a.idTimeout) {
            GLib.source_remove(a.idTimeout);
            this._timeouts.delete(a.idTimeout);
        }
        a.idTimeout = GLib.timeout_add(GLib.PRIORITY_DEFAULT, APILAR_MS, () => {
            this._timeouts?.delete(a.idTimeout);
            a.idTimeout = 0;
            this._apilar();
            return GLib.SOURCE_REMOVE;
        });
        this._timeouts.add(a.idTimeout);
    }

    _apilar() {
        const orden = ordenDeApilado(this._colocadasDelEspacio());
        for (const ventana of orden)
            ventana.raise();
        orden.at(-1)?.activate(global.get_current_time());
    }

    // El usuario ha cogido una ventana del espacio o se abre otro: no se apila más.
    _dejarDeApilar() {
        const a = this._apilado;
        if (a?.idTimeout) {
            GLib.source_remove(a.idTimeout);
            this._timeouts?.delete(a.idTimeout);
        }
        this._apilado = null;
    }

    // Ejecuta la primera tarea ya y cada una de las demás ARRANQUE_MS después de
    // la anterior, en el orden en que se pusieron (Chrome antes que sus apps web).
    _soltarCola(cola) {
        cola.shift()?.();
        cola.forEach((tarea, i) => {
            const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, (i + 1) * ARRANQUE_MS, () => {
                this._timeouts?.delete(id);
                tarea();
                return GLib.SOURCE_REMOVE;
            });
            this._timeouts.add(id);
        });
    }

    // Arranca una app cerrada igual que al pulsar su icono, no con su acción
    // «Nueva ventana»: así restaura su sesión (pestañas y rutas de la terminal,
    // pestañas de Chrome…). Si tras la espera aún faltan ventanas del espacio,
    // se abren como ventanas nuevas.
    _arrancarApp(app, clave) {
        app.activate();
        const id = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, ESPERA_RESTAURAR_S, () => {
            this._timeouts?.delete(id);
            const faltan = this._faltanEnGrupo(clave);
            for (let i = 0; i < faltan; i++)
                app.open_new_window(-1);
            return GLib.SOURCE_REMOVE;
        });
        this._timeouts.add(id);
    }

    // App web de Chrome con Chrome recién arrancado: se espera a que Chrome
    // restaure su sesión y solo se abre si su ventana sigue sin aparecer.
    _abrirSiFaltan(app, clave) {
        const id = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, ESPERA_RESTAURAR_S, () => {
            this._timeouts?.delete(id);
            if (this._faltanEnGrupo(clave) > 0)
                this._arrancarApp(app, clave);
            return GLib.SOURCE_REMOVE;
        });
        this._timeouts.add(id);
    }

    // Cierra todas las ventanas de todos los escritorios igual que el botón ×
    // de su barra de título: cada app recibe la petición de cierre normal, así
    // que las que tengan trabajo sin guardar preguntarán antes de cerrarse.
    // Chrome, VS Code y parecidos (ver seCierraEntera) se cierran enteros con la
    // señal de salida normal (SIGTERM, como al apagar), porque cerrados ventana
    // a ventana solo recuerdan la última al volver a abrirse.
    _cerrarTodas() {
        const ahora = global.get_current_time();
        const procesos = new Set();
        let cerradas = 0;
        for (const ventana of this._ventanasAbiertas()) {
            const pid = ventana.get_pid();
            if (pid > 1 && seCierraEntera(this._claveApp(ventana) ?? '')) {
                procesos.add(pid);
                cerradas++;
                continue;
            }
            if (!ventana.can_close())
                continue;
            ventana.delete(ahora);
            cerradas++;
        }
        for (const pid of procesos)
            Gio.Subprocess.new(['kill', '-TERM', String(pid)], Gio.SubprocessFlags.NONE);
        this._avisar(cerradas
            ? `Cerrando ${cerradas} ventanas. Las que tengan cambios sin guardar te preguntarán.`
            : 'No hay ventanas abiertas que cerrar.');
    }

    _pedirNombreEspacio() {
        if (this._dialogo)
            return;
        const dialogo = new ModalDialog.ModalDialog({styleClass: 'prompt-dialog'});
        this._dialogo = dialogo;

        dialogo.contentLayout.add_child(new St.Label({
            text: 'Guardar las ventanas abiertas como espacio de trabajo',
            style: 'font-weight: bold; padding-bottom: 12px;',
        }));
        const entrada = new St.Entry({
            hint_text: 'Nombre del espacio (si ya existe, se sustituye)',
            can_focus: true,
            x_expand: true,
        });
        dialogo.contentLayout.add_child(entrada);
        dialogo.setInitialKeyFocus(entrada);

        const aceptar = () => {
            const nombre = entrada.get_text().trim();
            if (!nombre)
                return;
            dialogo.close();
            try {
                this._guardarEspacio(nombre);
            } catch (e) {
                logError(e, NOMBRE);
                this._avisar(`Error: ${e.message}`);
            }
        };
        entrada.clutter_text.connect('activate', aceptar);
        dialogo.setButtons([
            {label: 'Cancelar', action: () => dialogo.close(), key: Clutter.KEY_Escape},
            {label: 'Guardar', action: aceptar, default: true},
        ]);
        dialogo.connect('closed', () => {
            if (this._dialogo === dialogo)
                this._dialogo = null;
        });
        dialogo.open();
    }

    _botonDeEspacio(icono, descripcion, accion) {
        const boton = new St.Button({
            child: new St.Icon({icon_name: icono, style_class: 'popup-menu-icon'}),
            style_class: 'button',
            style: 'padding: 2px 6px; margin-left: 4px;',
            can_focus: true,
            accessible_name: descripcion,
        });
        boton.connect('clicked', () => {
            this._indicador.menu.close();
            this._protegido(accion);
        });
        return boton;
    }

    _reconstruirEspacios() {
        // Cada espacio es un botón en el nivel principal del menú: un clic lo abre.
        const seccion = this._seccionEspacios;
        if (!seccion)
            return;
        seccion.removeAll();
        seccion.addMenuItem(new PopupMenu.PopupSeparatorMenuItem('Espacios de trabajo'));

        const nombres = Object.keys(this._config.espacios)
            .sort((a, b) => a.localeCompare(b));
        for (const nombre of nombres) {
            const item = new PopupMenu.PopupImageMenuItem(nombre, 'view-app-grid-symbolic');
            item.label.x_expand = true;
            item.accessible_name = `Abrir el espacio ${nombre}`;
            item.connect('activate', () => this._protegido(() => this._abrirEspacio(nombre)));

            item.add_child(this._botonDeEspacio('view-refresh-symbolic',
                `Actualizar el espacio ${nombre} con las ventanas abiertas`,
                () => this._guardarEspacio(nombre)));
            item.add_child(this._botonDeEspacio('user-trash-symbolic',
                `Borrar el espacio ${nombre}`,
                () => this._borrarEspacio(nombre)));
            seccion.addMenuItem(item);
        }
        if (!nombres.length) {
            const vacio = new PopupMenu.PopupMenuItem('Aún no hay espacios guardados', {reactive: false});
            seccion.addMenuItem(vacio);
        }

        const guardar = new PopupMenu.PopupImageMenuItem(
            'Guardar ventanas abiertas como espacio…', 'list-add-symbolic');
        guardar.connect('activate', () => this._protegido(() => this._pedirNombreEspacio()));
        seccion.addMenuItem(guardar);
    }

    _protegido(fn) {
        try {
            fn();
        } catch (e) {
            logError(e, NOMBRE);
            this._avisar(`Error: ${e.message}`);
        }
    }

    // -------------------------------------------------------------- indicador

    _crearIndicador() {
        this._indicador = new PanelMenu.Button(0.0, NOMBRE, false);
        this._indicador.add_child(new St.Icon({
            gicon: Gio.icon_new_for_string(
                `${this.path}/icons/window-anchor-symbolic.svg`),
            style_class: 'system-status-icon',
        }));
        const menu = this._indicador.menu;

        this._seccionEspacios = new PopupMenu.PopupMenuSection();
        menu.addMenuItem(this._seccionEspacios);
        this._reconstruirEspacios();
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const interruptor = new PopupMenu.PopupSwitchMenuItem(
            'Colocar ventanas al abrirlas', this._config.colocarAlAbrir);
        interruptor.connect('toggled', (_item, activo) => {
            this._config.colocarAlAbrir = activo;
            this._guardarConfig();
        });
        menu.addMenuItem(interruptor);
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const accion = (texto, fn) => {
            const item = new PopupMenu.PopupMenuItem(texto);
            item.connect('activate', () => this._protegido(fn));
            menu.addMenuItem(item);
        };

        accion('Guardar disposición de todas las ventanas', () => this._guardarTodas());
        accion('Guardar solo la ventana activa', () => this._guardarActiva());
        accion('Olvidar la app de la ventana activa', () => this._olvidarActiva());
        accion('Recolocar ahora las ventanas abiertas', () => this._recolocarTodas());
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        accion('Cerrar todas las ventanas', () => this._cerrarTodas());
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        accion('Editar archivo de disposición', () => {
            if (!GLib.file_test(RUTA_CONFIG, GLib.FileTest.EXISTS))
                this._guardarConfig();
            Gio.AppInfo.launch_default_for_uri(
                Gio.File.new_for_path(RUTA_CONFIG).get_uri(), null);
        });
        accion('Recargar archivo de disposición', () => {
            this._config = this._cargarConfig();
            interruptor.setToggleState(this._config.colocarAlAbrir);
            this._reconstruirEspacios();
            this._avisar('Disposición recargada.');
        });

        // top-bar-organizer sustituye Panel._addToPanelBox y, tras añadir el
        // indicador, recorre todo el panel. Si hay un icono de bandeja antiguo
        // (XEmbed, p. ej. Steam) lanza un TypeError aunque nuestro indicador ya
        // esté puesto. Lo registramos y seguimos para no quedar en ERROR.
        try {
            Main.panel.addToStatusArea(this.uuid, this._indicador);
        } catch (e) {
            if (Main.panel.statusArea[this.uuid] !== this._indicador)
                throw e;
            console.warn(`${NOMBRE}: error ajeno al añadir el indicador: ${e}`);
        }
    }
}

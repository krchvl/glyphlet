<div align="center">

<img src="src/assets/brand/glyphlet-icon-light-vector.svg" alt="Logotipo de Glyphlet" width="76" />

# Glyphlet

**Traducción privada. Justo donde lees.**

Páginas web y texto traducidos en tu dispositivo. Sin cuenta. Sin clave de API de traducción.

[![Status: Preview](https://img.shields.io/badge/status-preview-64748B?style=flat-square)](#instalación)
[![Chrome 127+](https://img.shields.io/badge/Chrome-127%2B-4285F4?style=flat-square&logo=googlechrome&logoColor=white)](docs/compatibility.md)
[![Firefox Desktop 149+](https://img.shields.io/badge/Firefox-149%2B-FF7139?style=flat-square&logo=firefoxbrowser&logoColor=white)](docs/compatibility.md)
[![Translation: On device](https://img.shields.io/badge/translation-on_device-4D4CEB?style=flat-square)](#privacidad-y-seguridad)

[English](README.md) · [Deutsch](README.de.md) · **Español** · [Français](README.fr.md) · [Italiano](README.it.md) · [简体中文](README.zh-CN.md)

La traducción cubre las secciones para usuarios. El desarrollo, los comandos de comprobación y la arquitectura solo están en el [README en inglés](README.md).

</div>

## Traducir en la ventana emergente

Elige un par de idiomas, escribe o pega texto y lee la traducción junto al original. Invierte la dirección cuando la conversación cambie de sentido.

<p align="center">
  <img src="docs/media/text-translation.gif" alt="Ventana emergente real de Glyphlet: se escribe texto en inglés, se recibe español, se intercambian los idiomas y se traduce una frase nueva del español al inglés" width="504" />
</p>

<p align="center">
  <sub>Inglés → español → inglés · Traducción local real · Hasta 5000 caracteres</sub>
</p>

## Leer la página completa

Traduce el contenido apto de la página en su sitio, conserva los enlaces y el formato en línea compatibles y vuelve al original con **Restaurar original**.

![Traducción de un artículo en inglés al español y restauración de la página original](docs/media/page-translation.gif)

<details>
<summary>Ver la página traducida como imagen fija</summary>

![Página traducida del inglés al español junto a los controles de página de Glyphlet](docs/media/page-translation.png)

</details>

## Tu tema, tu espacio de trabajo

El mismo espacio compacto en **Sistema**, **Claro** y **Oscuro**, con selectores de idioma con búsqueda y controles de copia a mano.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/popup-dark.png" />
    <img src="docs/media/popup-light.png" alt="Traductor de texto compacto de Glyphlet con inglés y español en paralelo en el tema preferido" width="460" />
  </picture>
</p>

<p align="center">
  <sub><a href="docs/media/popup-light.png">Ver claro</a> · <a href="docs/media/popup-dark.png">Ver oscuro</a> · <a href="docs/media/README.md">Acerca de las capturas</a></sub>
</p>

### Traducción de páginas a mano

La oferta compacta **«¿Traducir esta página?»** aparece sobre el traductor de texto. Ábrela para elegir los idiomas de la página, iniciar la traducción y ajustar la traducción automática y las sugerencias para el sitio.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/popup-offer-dark.png" />
    <img src="docs/media/popup-offer-light.png" alt="Traductor de texto de Glyphlet con la oferta compacta para traducir la página y la dirección de inglés a español encima" width="420" />
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/popup-page-controls-dark.png" />
    <img src="docs/media/popup-page-controls-light.png" alt="Controles de traducción de página desplegados con selectores de idioma de origen y destino, acción de traducir la página, traducción automática del sitio y preferencias de sugerencias" width="420" />
  </picture>
</p>

<p align="center">
  <sub>Oferta: <a href="docs/media/popup-offer-light.png">claro</a> / <a href="docs/media/popup-offer-dark.png">oscuro</a> · Controles de página: <a href="docs/media/popup-page-controls-light.png">claro</a> / <a href="docs/media/popup-page-controls-dark.png">oscuro</a></sub>
</p>

## Pensado para la lectura diaria

| Local por diseño                                                                                                     | Páginas habituales                                                                                                | Preferencias personales                                                                                                  |
| :------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------- |
| Bergamot se ejecuta en tu dispositivo. Los recursos de idioma descargados se reutilizan en traducciones posteriores. | Traduce en el sitio, conserva la estructura compatible de la página y restaura el original cuando lo necesites.   | Guarda pares de idiomas, traduce sitios automáticamente y controla qué sitios e idiomas ofrecen traducción.               |

Los diccionarios integrados y tus propias frases guardadas mantienen coherentes las traducciones de oraciones o segmentos completos. Los recursos de idioma se descargan en la primera solicitud de traducción; cambiar una preferencia no inicia ninguna descarga. Las direcciones disponibles provienen del catálogo incluido y algunas usan un idioma intermedio.

La interfaz sigue el idioma del navegador de forma predeterminada (inglés, ruso, alemán, español, francés, italiano o chino simplificado) y se puede cambiar en los ajustes; los idiomas de traducción se eligen por separado en la ventana emergente.

---

## Instalación

Glyphlet está en vista previa. Compila el código fuente actual para probar la versión documentada aquí.

**Requisitos:** Node.js >= 22.15.0 y pnpm 12.16.1, tal como se fijan en [package.json](package.json). Usa pnpm para instalar dependencias y ejecutar los scripts del proyecto.

```sh
git clone https://github.com/krchvl/glyphlet.git
cd glyphlet
pnpm install --frozen-lockfile
```

### Chrome / Chromium

```sh
pnpm build
```

1. Abre `chrome://extensions` y activa el **modo de desarrollador**.
2. Elige **Cargar descomprimida** y selecciona `.output/chrome-mv3`.
3. Fija Glyphlet, abre una página web y elige un par de idiomas en la ventana emergente.

### Firefox para escritorio

```sh
pnpm build:firefox
```

1. Abre `about:debugging#/runtime/this-firefox`.
2. Elige **Cargar complemento temporal** y selecciona `.output/firefox-mv3/manifest.json`.
3. Concede a la extensión acceso a las páginas que quieras traducir.

Los complementos temporales de Firefox se eliminan al reiniciar el navegador. Las versiones mínimas configuradas son Chrome 127 y Firefox Desktop 149; consulta la [compatibilidad con navegadores](docs/compatibility.md) para detalles de ejecución y restricciones.

Las compilaciones de producción descargan y verifican por hash los archivos del motor fijados. También se necesita conexión de red para la primera descarga de los recursos de un par de idiomas.

## Privacidad y seguridad

- **Traducción local:** el contenido de las páginas, el texto escrito y las frases del diccionario se procesan en tu dispositivo, sin una API de traducción remota.
- **Recursos verificados:** los datos de idioma se descargan desde el CDN de Mozilla configurado en el catálogo incluido. La instalación comprueba tamaños de archivo y hashes SHA-256. El código ejecutable del motor se empaqueta con la extensión.
- **Almacenamiento local:** las preferencias, el último texto escrito y el último resultado correcto se guardan en `storage.local`; los binarios de idioma y los diccionarios en IndexedDB. Los ajustes de privacidad incluyen la limpieza del texto guardado y de las decisiones de traducción de páginas.
- **Acceso explícito del navegador:** el acceso a hosts HTTP/HTTPS habilita la traducción de páginas; la navegación por marcos usa `webNavigation`. Chromium también usa un documento fuera de pantalla y una regla de cabecera de solicitud específica del CDN.
- **Contenido no confiable:** los mensajes en tiempo de ejecución se validan, el HTML traducido usa una lista de permitidos estricta y el DOM original se conserva para la restauración.

Consulta el [modelo de seguridad](docs/security.md), los [permisos del navegador](docs/compatibility.md) y el [ciclo de vida de los modelos](docs/models.md) para los detalles de implementación.

<details>
<summary>Restricciones del navegador y alcance actual</summary>

Glyphlet traduce actualmente contenido HTML compatible de páginas y texto escrito en su ventana emergente. Las páginas internas del navegador, las tiendas de extensiones y los visores de PDF integrados están restringidos. Los bloques de página complejos pueden quedar en su idioma original cuando no es posible una reconstrucción segura.

Las sugerencias de idioma de la página usan el idioma declarado del documento. Las sustituciones de diccionario requieren una coincidencia inequívoca de todo el segmento o la oración; los términos parciales dentro de oraciones más largas y segmentos HTML no se sustituyen.

La calidad, la velocidad y el espacio de almacenamiento dependen de los recursos de idioma, el hardware y la estructura de la página. Consulta el [estado del proyecto](PROJECT_STATE.md) y los [riesgos técnicos](docs/technical-risks.md) para la cobertura de verificación y el trabajo pendiente.

</details>

## Documentación

[Índice de documentación](docs/README.md) · [Uso de Glyphlet](docs/usage.md)

[Estado del proyecto](PROJECT_STATE.md) · [Arquitectura](docs/architecture.md) · [Compatibilidad con navegadores](docs/compatibility.md) · [Sistema de diseño de la interfaz](docs/ui/design-system.md)

La documentación técnica y `docs/README.md` están escritos en inglés.

## Contribuir y soporte

[Informa de un error o propone una función](https://github.com/krchvl/glyphlet/issues/new/choose) o revisa las [solicitudes de incorporación](https://github.com/krchvl/glyphlet/pulls). Al informar de un problema, incluye la versión del navegador, la dirección de idioma y una reproducción mínima. Usa un ejemplo público o sintético en lugar de contenido privado de una página.

Antes de contribuir, lee [AGENTS.md](AGENTS.md) y la documentación correspondiente. Mantén los cambios centrados, añade pruebas de regresión para las correcciones de comportamiento y ejecuta las comprobaciones adecuadas para los navegadores afectados.

## Licencia y atribución

El código propio de la aplicación Glyphlet se distribuye bajo la [licencia MIT](LICENSE), salvo que un archivo indique lo contrario. Los componentes de terceros conservan sus licencias: Bergamot y los modelos de traducción de Mozilla descargados están cubiertos por MPL-2.0; las dependencias incluidas incluyen componentes con licencias MIT, Apache-2.0 y OFL.

Consulta los [avisos de terceros](THIRD_PARTY_NOTICES.md), los [textos de licencia](LICENSES/) y los [requisitos de licencia](docs/license.md). Las compilaciones incluyen un inventario generado de dependencias y los textos completos de las licencias de las dependencias incluidas. Glyphlet no está afiliado a Mozilla ni cuenta con su respaldo.

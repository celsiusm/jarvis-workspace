"""core/texto_archivo.py: what the editor reads from a file goes back to the same bytes."""
import pytest

from plotspace.core import texto_archivo as T


@pytest.mark.parametrize('datos,texto,codificacion', [
    (b'', '', 'utf-8'),
    ('día\nñandú\n'.encode(), 'día\nñandú\n', 'utf-8'),
    (b'a\r\nb\r\n', 'a\nb\n', 'utf-8'),
    (b'a\rb', 'a\nb', 'utf-8'),
    (b'\xef\xbb\xbfhola\r\n', 'hola\n', 'utf-8-bom'),
    ('\ufeffaño\r\n'.encode('utf-16-le'), 'año\n', 'utf-16-le'),
    ('\ufeffaño\n'.encode('utf-16-be'), 'año\n', 'utf-16-be'),
    (b'a\xf1o \x93si\x94 \x81\r\n', 'a\xf1o “si” \x81\n', 'windows-1252'),
])
def test_ida_y_vuelta(datos, texto, codificacion):
    a = T.leer(datos)
    assert (a.texto, a.codificacion, a.motivo) == (texto, codificacion, '')
    assert T.escribir(texto, datos) == datos            # nothing changed → the very same bytes


def test_editar_conserva_el_formato():
    assert T.escribir('a\nx\nb\n', b'\xef\xbb\xbfa\r\nb\r\n') == b'\xef\xbb\xbfa\r\nx\r\nb\r\n'
    assert T.escribir('año nuevo\n', b'a\xf1o\n') == b'a\xf1o nuevo\n'
    assert T.escribir('a\r\nb', b'x\n') == b'a\nb'      # a client that sends CRLF doesn't mix them


def test_finales_mezclados_cambia_solo_lo_editado():
    antes = b'1\r\n2\n3\r\n4\n5\r\n'
    assert T.escribir('1\n2\nTRES\nnueva\n4\n5\n', antes) == b'1\r\n2\nTRES\r\nnueva\r\n4\n5\r\n'
    assert T.escribir('1\n2\n3\n4\n5\n6', antes) == b'1\r\n2\n3\r\n4\n5\r\n6'
    assert T.escribir('', antes) == b''


def test_archivo_nuevo_es_utf8_con_lf():
    assert T.escribir('ñ\n', None) == 'ñ\n'.encode()


@pytest.mark.parametrize('datos', [
    b'MZ\x00\x00\x90', b'a' * 5000 + b'\x00', b'%PDF-1.7\n\x01\x02\xe2\xe3\xcf\xd3', b'\xff\xfe\x00\x00a\x00\x00\x00',
    b'\xff\xfea',
])
def test_lo_que_no_es_texto(datos):
    assert T.leer(datos) is None
    with pytest.raises(T.NoEsTexto):
        T.escribir('hola', datos)


def test_utf8_con_bytes_rotos_se_lee_pero_no_se_escribe():
    # Guessing an encoding here would mix two in one file.
    datos = 'canción niño '.encode() + b'\xc3 \xff\n'
    a = T.leer(datos)
    assert a.motivo == 'codificacion' and a.texto.startswith('canción niño ')
    with pytest.raises(T.NoEsTexto):
        T.escribir(a.texto, datos)


def test_un_caracter_que_la_codificacion_no_tiene():
    with pytest.raises(T.CaracterImposible) as e:
        T.escribir('a\xf1o → 1\n', b'a\xf1o\n')
    assert e.value.caracter == '→' and e.value.codificacion == 'windows-1252'
    with pytest.raises(T.CaracterImposible):
        T.escribir('x\ud83d', None)


def test_la_version_es_del_contenido():
    assert T.version(b'a') == T.version(b'a') != T.version(b'a\r')

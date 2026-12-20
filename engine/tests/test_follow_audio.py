import struct

from tp_engine.audio import FRAME_BYTES, segment_utterances
from tp_engine.follow import ScriptMatcher


def _frame(amplitude):
    return struct.pack(f"<{FRAME_BYTES // 2}h", *([amplitude] * (FRAME_BYTES // 2)))


def test_segmentation():
    loud = _frame(5000)
    quiet = _frame(0)
    frames = [loud] * 5 + [quiet] * 30 + [loud] * 3
    utterances = segment_utterances(frames)
    assert len(utterances) == 2
    assert utterances[0].count(loud) >= 5


def test_matcher_basic_and_window():
    items = [
        {"kind": "text", "text": "Selamat pagi semuanya."},
        {"kind": "text", "text": "Hari ini saya membahas tiga hal penting."},
        {"kind": "text", "text": "Pertama kita lihat masalahnya."},
        {"kind": "text", "text": "Kedua solusinya adalah otomatisasi."},
    ]
    m = ScriptMatcher(items)
    hit = m.match("hari ini saya membahas tiga hal")
    assert hit is not None
    idx, conf = hit
    assert idx == 1 and conf > 0.5
    # ujaran tak dikenal di dekat posisi sekarang tidak boleh loncat jauh
    hit2 = m.match("cuaca hari ini sangat cerah sekali")
    if hit2:
        assert abs(hit2[0] - 1) <= 5


def test_matcher_empty():
    assert ScriptMatcher([]).match("halo") is None

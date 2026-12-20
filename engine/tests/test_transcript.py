import re
import time

from tp_engine.transcript import TranscriptSink, format_ts


def test_format_ts_matches_hhmmss():
    ts = time.mktime(time.localtime(0, time.localtime().tm_gmtoff)) if False else 0.0
    # Pakai time.localtime agar selalu valid di zona lokal
    out = format_ts(0.0)
    assert re.fullmatch(r"\d{2}:\d{2}:\d{2}", out)


def test_save_writes_one_line_per_call(tmp_path):
    sink = TranscriptSink(directory=tmp_path)
    t0 = 1700000000.0
    sink.save("them", t0, "Hello world")
    sink.save("them", t0, "Second line")
    sink.save("me", t0, "Halo dunia")
    them = (tmp_path / "transcript-them.txt").read_text()
    me = (tmp_path / "transcript-me.txt").read_text()
    assert len(them.strip().split("\n")) == 2
    assert len(me.strip().split("\n")) == 1
    for line in them.strip().split("\n") + me.strip().split("\n"):
        assert re.fullmatch(r"\d{2}:\d{2}:\d{2} .+", line), line


def test_save_skips_empty_text(tmp_path):
    sink = TranscriptSink(directory=tmp_path)
    sink.save("them", 0.0, "")
    assert not (tmp_path / "transcript-them.txt").exists()

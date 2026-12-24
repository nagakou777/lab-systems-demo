import os

from smbclient import _local


def exists(unc, **_):
    return os.path.exists(_local(unc))

class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1284"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1284/Dovo-Server-Nightly-0.0.9-nightly.1284-macos-arm64.tar.gz"
      sha256 "c453d3717e3f2814f7498565adf630efc51b907926ef61434aa153068ccb65de"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1284/Dovo-Server-Nightly-0.0.9-nightly.1284-linux-arm64.tar.gz"
      sha256 "d7332528c75cc74ee8f59688a7afccb9b5a0a9671e2fcba321778c3b76e7021b"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1284/Dovo-Server-Nightly-0.0.9-nightly.1284-linux-x64.tar.gz"
      sha256 "9e4e56e37956144609814234f6bf1cd67eb0729527045c6553638c090d200bce"
    end
  end
  def install
    libexec.install Dir["*"]
    bin.install_symlink libexec/"bin/dovo-server-nightly"
  end
  def caveats
    <<~EOS
      Configure: dovo-server-nightly setup
      Start:     dovo-server-nightly start
      Pair:      dovo-server-nightly pair
      Finish active work and stop before upgrading, then start again.
      Data is stored in ~/.dovo by default and is never removed by uninstall.
      This formula does not register an automatic login service.
    EOS
  end
  test do
    assert_match "Usage:", shell_output("#{bin}/dovo-server-nightly --help")
  end
end

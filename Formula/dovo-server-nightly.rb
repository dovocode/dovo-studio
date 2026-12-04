class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1170"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1170/Dovo-Server-Nightly-0.0.9-nightly.1170-macos-arm64.tar.gz"
      sha256 "686e358e8c4441a448401178d6b1197940f20185fc755adcf72e115b95814514"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1170/Dovo-Server-Nightly-0.0.9-nightly.1170-linux-arm64.tar.gz"
      sha256 "d861fa40da22b1e177a552d3a9c9cfb798ddacf7a9c064f7cd8d75778d36f4c8"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1170/Dovo-Server-Nightly-0.0.9-nightly.1170-linux-x64.tar.gz"
      sha256 "610a826c53691460284a406f5c136f3f7dbaa2ad1e3cc71d85ae59a08ec4fbee"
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

class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1373"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1373/Dovo-Server-Nightly-0.0.9-nightly.1373-macos-arm64.tar.gz"
      sha256 "57b5858e0c5be5c2cafbfcf32a57a54cabb8d8bd55dedaf9dcce5ab73fd0a8a3"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1373/Dovo-Server-Nightly-0.0.9-nightly.1373-linux-arm64.tar.gz"
      sha256 "63ed2b7e69510f444a5e25304db99aa41c568598ea4a392c8b6fe16223dc85f3"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1373/Dovo-Server-Nightly-0.0.9-nightly.1373-linux-x64.tar.gz"
      sha256 "8dd6eeb7df68a8f63df9d6832d168b0e6b72aa277a455abccd2b631f27614fa2"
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

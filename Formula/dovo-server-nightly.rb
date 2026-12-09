class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1227"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1227/Dovo-Server-Nightly-0.0.9-nightly.1227-macos-arm64.tar.gz"
      sha256 "40c564626637f9be2a4f5cd4be77ce2c05b9bdb04eb20631567e1f74c04eb835"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1227/Dovo-Server-Nightly-0.0.9-nightly.1227-linux-arm64.tar.gz"
      sha256 "9d77bef8125ef3ea7e2d0f6ab716d1bfa1f4bbf10a2b20fff37a1f5d8481853c"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1227/Dovo-Server-Nightly-0.0.9-nightly.1227-linux-x64.tar.gz"
      sha256 "c01d53f7d2c7b805d789ccea2d0668eba8cf1f66d3aa2dfaefca72320233f648"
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

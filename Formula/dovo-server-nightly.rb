class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1318"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1318/Dovo-Server-Nightly-0.0.9-nightly.1318-macos-arm64.tar.gz"
      sha256 "4bc7ae7c43e010a2faf79e478fc46bee7133e5d003d0f8778530bbbbfe491057"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1318/Dovo-Server-Nightly-0.0.9-nightly.1318-linux-arm64.tar.gz"
      sha256 "db88bf550da814fef87abfc3e39093b16f0080fbd878a96bd395b047cc7e264d"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1318/Dovo-Server-Nightly-0.0.9-nightly.1318-linux-x64.tar.gz"
      sha256 "4dc85ff59d249a87ab6365ef0130fd251dbaf5f8a9f58aab3266f1f8a1ba97a3"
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

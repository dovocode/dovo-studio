#import <Foundation/Foundation.h>
#import <Security/AuthorizationPlugin.h>
#import <Security/AuthorizationTags.h>

// Mechanism `DovoLockedUse:consume,privileged`. It allows an unlock only when the root broker
// confirms one verified grant. Every other outcome is Deny, so the rule continues to the normal
// login window. UserCanceled would stop the whole evaluation and block Touch ID and the password.

static NSString *const kBrokerService = @"com.dovo.studio.locked-use.broker";
static const int64_t kBrokerTimeout = 1500 * NSEC_PER_MSEC;

@protocol DovoLockedUseConsumer
- (void)consumeGrantWithReply:(void (^)(BOOL allowed))reply;
@end

typedef struct {
  const AuthorizationCallbacks *callbacks;
} DovoPlugin;

typedef struct {
  const AuthorizationCallbacks *callbacks;
  AuthorizationEngineRef engine;
  bool consumes;
} DovoMechanism;

static BOOL BrokerAllowsUnlock(void) {
  __block BOOL allowed = NO;
  dispatch_semaphore_t done = dispatch_semaphore_create(0);
  // Privileged looks in the system domain, where only root can register a service.
  NSXPCConnection *connection =
      [[NSXPCConnection alloc] initWithMachServiceName:kBrokerService
                                               options:NSXPCConnectionPrivileged];
  connection.remoteObjectInterface =
      [NSXPCInterface interfaceWithProtocol:@protocol(DovoLockedUseConsumer)];
  [connection resume];
  id<DovoLockedUseConsumer> broker =
      [connection remoteObjectProxyWithErrorHandler:^(NSError *error) {
        dispatch_semaphore_signal(done);
      }];
  [broker consumeGrantWithReply:^(BOOL reply) {
    allowed = reply;
    dispatch_semaphore_signal(done);
  }];
  BOOL answered =
      dispatch_semaphore_wait(done, dispatch_time(DISPATCH_TIME_NOW, kBrokerTimeout)) == 0;
  [connection invalidate];
  return answered && allowed;
}

static OSStatus MechanismCreate(AuthorizationPluginRef plugin, AuthorizationEngineRef engine,
                                AuthorizationMechanismId mechanismId,
                                AuthorizationMechanismRef *mechanism) {
  DovoMechanism *created = calloc(1, sizeof(DovoMechanism));
  if (created == NULL) return errAuthorizationInternal;
  created->callbacks = ((DovoPlugin *)plugin)->callbacks;
  created->engine = engine;
  created->consumes = strcmp(mechanismId, "consume") == 0;
  *mechanism = created;
  return errAuthorizationSuccess;
}

static OSStatus MechanismInvoke(AuthorizationMechanismRef reference) {
  DovoMechanism *mechanism = reference;
  AuthorizationResult result = kAuthorizationResultDeny;
  @autoreleasepool {
    @try {
      if (mechanism->consumes && BrokerAllowsUnlock()) result = kAuthorizationResultAllow;
    } @catch (NSException *exception) {
      result = kAuthorizationResultDeny;
    }
  }
  return mechanism->callbacks->SetResult(mechanism->engine, result);
}

static OSStatus MechanismDeactivate(AuthorizationMechanismRef reference) {
  DovoMechanism *mechanism = reference;
  return mechanism->callbacks->DidDeactivate(mechanism->engine);
}

static OSStatus MechanismDestroy(AuthorizationMechanismRef reference) {
  free(reference);
  return errAuthorizationSuccess;
}

static OSStatus PluginDestroy(AuthorizationPluginRef plugin) {
  free(plugin);
  return errAuthorizationSuccess;
}

static const AuthorizationPluginInterface kPluginInterface = {
    .version = kAuthorizationPluginInterfaceVersion,
    .PluginDestroy = PluginDestroy,
    .MechanismCreate = MechanismCreate,
    .MechanismInvoke = MechanismInvoke,
    .MechanismDeactivate = MechanismDeactivate,
    .MechanismDestroy = MechanismDestroy,
};

__attribute__((visibility("default"))) OSStatus AuthorizationPluginCreate(
    const AuthorizationCallbacks *callbacks, AuthorizationPluginRef *plugin,
    const AuthorizationPluginInterface **interface) {
  DovoPlugin *created = calloc(1, sizeof(DovoPlugin));
  if (created == NULL) return errAuthorizationInternal;
  created->callbacks = callbacks;
  *plugin = created;
  *interface = &kPluginInterface;
  return errAuthorizationSuccess;
}

import { Inject, Injectable, type LoggerService } from "@nestjs/common";
import { LOGGER, type Logger } from "@sta/application";

/**
 * Routes NestJS's own log lines into the structured `Logger` port, as event `nest.<context>`.
 * Nest's routine startup chatter goes to debug so `info` stays meaningful.
 */
@Injectable()
export class NestLoggerAdapter implements LoggerService {
  constructor(@Inject(LOGGER) private readonly logger: Logger) {}

  log(message: unknown, context?: string): void {
    this.logger.debug(this.event(context), {}, String(message));
  }

  error(message: unknown, stack?: string, context?: string): void {
    this.logger.error(this.event(context), stack ? { stack } : {}, String(message));
  }

  warn(message: unknown, context?: string): void {
    this.logger.warn(this.event(context), {}, String(message));
  }

  debug(message: unknown, context?: string): void {
    this.logger.debug(this.event(context), {}, String(message));
  }

  verbose(message: unknown, context?: string): void {
    this.logger.debug(this.event(context), {}, String(message));
  }

  fatal(message: unknown, context?: string): void {
    this.logger.fatal(this.event(context), {}, String(message));
  }

  private event(context: string | undefined): string {
    return `nest.${context ?? "app"}`;
  }
}
